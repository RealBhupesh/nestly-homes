import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { UUID_RE, getAdminDb } from "@/lib/trust-db";

// Public owner reputation, computed from real data only:
//   * ratings from listing_reviews on the owner's listings
//   * response rate + median first-response time from conversations/messages
//   * verified-owner status and member-since from profiles

export interface OwnerReputation {
  ownerId: string;
  displayName: string | null;
  verified: boolean;
  memberSince: string | null;
  reviewCount: number;
  avgRating: number | null;
  avgOwner: number | null;
  avgAccuracy: number | null;
  avgDeposit: number | null;
  avgMaintenance: number | null;
  /** Conversations considered for the response stats (last 180 days, max 200). */
  conversationsConsidered: number;
  /** 0–1, null when there's not enough data (< 3 conversations). */
  responseRate: number | null;
  /** Median minutes to the owner's first reply, null when not enough data. */
  medianResponseMinutes: number | null;
}

const MIN_CONVERSATIONS = 3;

function avg(values: unknown[]): number | null {
  const v = values.filter((x): x is number => typeof x === "number");
  if (!v.length) return null;
  return Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

interface Msg {
  conversation_id: string;
  sender_id: string;
  created_at: string;
  kind?: string | null;
}

/** Pure: response stats from conversations + their messages (exported for tests). */
export function responseStats(
  ownerId: string,
  convs: { id: string; seeker_id: string }[],
  messages: Msg[],
): { considered: number; rate: number | null; medianMinutes: number | null } {
  const byConv = new Map<string, Msg[]>();
  for (const m of messages) {
    if (m.kind === "system") continue;
    const arr = byConv.get(m.conversation_id) ?? [];
    arr.push(m);
    byConv.set(m.conversation_id, arr);
  }
  let considered = 0;
  let replied = 0;
  const minutes: number[] = [];
  for (const c of convs) {
    const msgs = (byConv.get(c.id) ?? []).sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
    const firstSeeker = msgs.find((m) => m.sender_id === c.seeker_id);
    if (!firstSeeker) continue;
    considered += 1;
    const t0 = new Date(firstSeeker.created_at).getTime();
    const reply = msgs.find(
      (m) => m.sender_id === ownerId && new Date(m.created_at).getTime() >= t0,
    );
    if (reply) {
      replied += 1;
      minutes.push((new Date(reply.created_at).getTime() - t0) / 60000);
    }
  }
  if (considered < MIN_CONVERSATIONS) return { considered, rate: null, medianMinutes: null };
  const med = median(minutes);
  return {
    considered,
    rate: replied / considered,
    medianMinutes: med == null ? null : Math.round(med),
  };
}

async function computeReputation(db: SupabaseClient, ownerId: string): Promise<OwnerReputation> {
  const since = new Date(Date.now() - 180 * 86400_000).toISOString();
  const [profileRes, listingsRes, convRes] = await Promise.all([
    db.from("profiles").select("*").eq("id", ownerId).maybeSingle(),
    db.from("listings").select("id").eq("owner_id", ownerId).limit(500),
    db
      .from("conversations")
      .select("id, seeker_id")
      .eq("owner_id", ownerId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const profile = (profileRes.data ?? null) as {
    display_name?: string | null;
    is_verified_owner?: boolean | null;
    created_at?: string | null;
  } | null;

  const listingIds = ((listingsRes.data ?? []) as { id: string }[]).map((l) => l.id);
  let reviews: Record<string, unknown>[] = [];
  if (listingIds.length) {
    const { data } = await db
      .from("listing_reviews")
      .select("*")
      .in("listing_id", listingIds)
      .limit(1000);
    reviews = (data ?? []) as Record<string, unknown>[];
  }

  const convs = (convRes.data ?? []) as { id: string; seeker_id: string }[];
  let messages: Msg[] = [];
  if (convs.length) {
    const { data } = await db
      .from("messages")
      .select("conversation_id, sender_id, created_at, kind")
      .in(
        "conversation_id",
        convs.map((c) => c.id),
      )
      .order("created_at", { ascending: true })
      .limit(5000);
    messages = (data ?? []) as Msg[];
  }
  const stats = responseStats(ownerId, convs, messages);

  return {
    ownerId,
    displayName: profile?.display_name ?? null,
    verified: Boolean(profile?.is_verified_owner),
    memberSince: profile?.created_at ?? null,
    reviewCount: reviews.length,
    avgRating: avg(reviews.map((r) => r.rating)),
    avgOwner: avg(reviews.map((r) => r.rating_owner)),
    avgAccuracy: avg(reviews.map((r) => r.rating_accuracy)),
    avgDeposit: avg(reviews.map((r) => r.rating_deposit)),
    avgMaintenance: avg(reviews.map((r) => r.rating_maintenance)),
    conversationsConsidered: stats.considered,
    responseRate: stats.rate,
    medianResponseMinutes: stats.medianMinutes,
  };
}

const cache = new Map<string, { at: number; value: OwnerReputation }>();
const TTL_MS = 10 * 60 * 1000;

/**
 * Public, cached for 10 minutes per server instance. Pass `ownerId`, or
 * `listingId` (resolved server-side for published listings, so the public
 * listing payload never needs to expose owner IDs). Returns null when the
 * owner can't be resolved (e.g. demo listings).
 */
export const getOwnerReputation = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) =>
    z
      .object({
        ownerId: z.string().uuid().optional(),
        listingId: z.string().trim().min(1).max(200).optional(),
      })
      .refine((v) => v.ownerId || v.listingId, "ownerId or listingId is required")
      .parse(input),
  )
  .handler(async ({ data }): Promise<OwnerReputation | null> => {
    const db = await getAdminDb();
    let ownerId = data.ownerId ?? null;
    if (!ownerId && data.listingId) {
      if (!UUID_RE.test(data.listingId)) return null;
      const { data: l } = await db
        .from("listings")
        .select("owner_id, status")
        .eq("id", data.listingId)
        .maybeSingle();
      const row = l as { owner_id?: string; status?: string } | null;
      if (!row?.owner_id || row.status !== "published") return null;
      ownerId = row.owner_id;
    }
    if (!ownerId) return null;
    const hit = cache.get(ownerId);
    const value =
      hit && Date.now() - hit.at < TTL_MS ? hit.value : await computeReputation(db, ownerId);
    if (!hit || hit.value !== value) {
      if (cache.size > 2000) cache.clear();
      cache.set(ownerId, { at: Date.now(), value });
    }
    // Don't echo internal owner IDs back when the caller only knew the listing.
    return data.ownerId ? value : { ...value, ownerId: "" };
  });
