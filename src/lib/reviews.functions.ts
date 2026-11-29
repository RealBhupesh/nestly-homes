import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { enforceRateLimit } from "@/lib/rate-limit";
import {
  FEATURE_UNAVAILABLE,
  UUID_RE,
  asDb,
  getAdminDb,
  isMissingColumn,
  isMissingRelation,
} from "@/lib/trust-db";

// Verified-stay reviews.
// Only people who actually interacted with a listing can review it:
//   * an accepted offer (offers table, if present)           → "offer"
//   * a completed tour, or a confirmed tour whose time passed → "tour"
//   * a conversation where the owner replied at least once    → "conversation"
// One review per user per listing; editable for 30 days; owners may post one
// public reply. All writes go through these server functions.

export const REVIEW_EDIT_WINDOW_DAYS = 30;
export type VerifiedBasis = "tour" | "conversation" | "offer";

export interface ReviewView {
  id: string;
  listing_id: string;
  user_id: string;
  rating: number;
  title: string | null;
  body: string;
  created_at: string;
  updated_at: string;
  rating_owner: number | null;
  rating_accuracy: number | null;
  rating_deposit: number | null;
  rating_maintenance: number | null;
  is_past_tenant: boolean;
  verified_visit: boolean;
  verified_basis: VerifiedBasis | null;
  owner_reply: string | null;
  owner_reply_at: string | null;
  reviewer_name: string | null;
  reviewer_avatar: string | null;
}

export interface ReviewSummary {
  count: number;
  avg: number;
  owner: number | null;
  accuracy: number | null;
  deposit: number | null;
  maintenance: number | null;
  verifiedCount: number;
}

type RawReview = Partial<ReviewView> & {
  id: string;
  listing_id: string;
  user_id: string;
  rating: number;
  body: string;
  created_at: string;
  updated_at: string;
};

function normalize(r: RawReview): Omit<ReviewView, "reviewer_name" | "reviewer_avatar"> {
  return {
    id: r.id,
    listing_id: r.listing_id,
    user_id: r.user_id,
    rating: r.rating,
    title: r.title ?? null,
    body: r.body,
    created_at: r.created_at,
    updated_at: r.updated_at,
    rating_owner: r.rating_owner ?? null,
    rating_accuracy: r.rating_accuracy ?? null,
    rating_deposit: r.rating_deposit ?? null,
    rating_maintenance: r.rating_maintenance ?? null,
    is_past_tenant: Boolean(r.is_past_tenant),
    verified_visit: Boolean(r.verified_visit),
    verified_basis: (r.verified_basis as VerifiedBasis | null) ?? null,
    owner_reply: r.owner_reply ?? null,
    owner_reply_at: r.owner_reply_at ?? null,
  };
}

function avgOf(values: (number | null)[]): number | null {
  const v = values.filter((x): x is number => typeof x === "number");
  if (!v.length) return null;
  return Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10;
}

export function summarize(reviews: ReviewView[]): ReviewSummary {
  return {
    count: reviews.length,
    avg: avgOf(reviews.map((r) => r.rating)) ?? 0,
    owner: avgOf(reviews.map((r) => r.rating_owner)),
    accuracy: avgOf(reviews.map((r) => r.rating_accuracy)),
    deposit: avgOf(reviews.map((r) => r.rating_deposit)),
    maintenance: avgOf(reviews.map((r) => r.rating_maintenance)),
    verifiedCount: reviews.filter((r) => r.verified_visit).length,
  };
}

async function withReviewers(db: SupabaseClient, rows: RawReview[]): Promise<ReviewView[]> {
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const map = new Map<string, { display_name: string | null; avatar_url: string | null }>();
  if (ids.length) {
    const { data } = await db.from("profiles").select("id, display_name, avatar_url").in("id", ids);
    for (const p of (data ?? []) as {
      id: string;
      display_name: string | null;
      avatar_url: string | null;
    }[]) {
      map.set(p.id, p);
    }
  }
  return rows.map((r) => ({
    ...normalize(r),
    reviewer_name: map.get(r.user_id)?.display_name ?? null,
    reviewer_avatar: map.get(r.user_id)?.avatar_url ?? null,
  }));
}

const listingIdSchema = z.string().trim().min(1).max(200);

/** Public: all reviews for a listing, newest first, with an aggregate summary. */
export const listListingReviews = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ listingId: listingIdSchema }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<{ reviews: ReviewView[]; summary: ReviewSummary; structured: boolean }> => {
      const db = await getAdminDb();
      const { data: rows, error } = await db
        .from("listing_reviews")
        .select("*")
        .eq("listing_id", data.listingId)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) {
        if (isMissingRelation(error)) {
          return { reviews: [], summary: summarize([]), structured: false };
        }
        throw new Error("Couldn't load reviews");
      }
      const raw = (rows ?? []) as RawReview[];
      const structured = raw.length === 0 ? true : "verified_visit" in (raw[0] ?? {});
      const reviews = await withReviewers(db, raw);
      return { reviews, summary: summarize(reviews), structured };
    },
  );

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

export interface Eligibility {
  eligible: boolean;
  basis: VerifiedBasis | null;
  isOwner: boolean;
  /** Why the viewer can't review (when not eligible). */
  reason: string | null;
}

async function listingOwnerId(db: SupabaseClient, listingId: string): Promise<string | null> {
  if (!UUID_RE.test(listingId)) return null;
  const { data } = await db.from("listings").select("owner_id").eq("id", listingId).maybeSingle();
  return (data as { owner_id?: string } | null)?.owner_id ?? null;
}

async function hasAcceptedOffer(db: SupabaseClient, uid: string, listingId: string) {
  // The offers table is created by another feature; probe it gracefully.
  try {
    const { data, error } = await db
      .from("offers")
      .select("id")
      .eq("listing_id", listingId)
      .eq("seeker_id", uid)
      .eq("status", "accepted")
      .limit(1);
    if (error) return false;
    return (data ?? []).length > 0;
  } catch {
    return false;
  }
}

async function hasVisited(db: SupabaseClient, uid: string, listingId: string) {
  const { data, error } = await db
    .from("tour_bookings")
    .select("status, slot_id")
    .eq("listing_id", listingId)
    .eq("seeker_id", uid)
    .in("status", ["completed", "confirmed"])
    .limit(20);
  if (error || !data?.length) return false;
  const rows = data as { status: string; slot_id: string }[];
  if (rows.some((r) => r.status === "completed")) return true;
  const slotIds = rows.map((r) => r.slot_id).filter(Boolean);
  if (!slotIds.length) return false;
  const { data: slots } = await db
    .from("tour_slots")
    .select("id, starts_at")
    .in("id", slotIds)
    .lt("starts_at", new Date().toISOString())
    .limit(1);
  return (slots ?? []).length > 0;
}

async function ownerReplied(db: SupabaseClient, uid: string, listingId: string) {
  const { data: convs, error } = await db
    .from("conversations")
    .select("id, owner_id")
    .eq("listing_id", listingId)
    .eq("seeker_id", uid)
    .limit(5);
  if (error || !convs?.length) return false;
  for (const c of convs as { id: string; owner_id: string | null }[]) {
    if (!c.owner_id) continue;
    const { count } = await db
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", c.id)
      .eq("sender_id", c.owner_id)
      .neq("kind", "system");
    if ((count ?? 0) > 0) return true;
  }
  return false;
}

export async function checkEligibility(
  db: SupabaseClient,
  uid: string,
  listingId: string,
): Promise<Eligibility> {
  const owner = await listingOwnerId(db, listingId);
  if (owner && owner === uid) {
    return {
      eligible: false,
      basis: null,
      isOwner: true,
      reason: "Owners can't review their own listing.",
    };
  }
  const [offer, tour, convo] = await Promise.all([
    hasAcceptedOffer(db, uid, listingId),
    hasVisited(db, uid, listingId),
    ownerReplied(db, uid, listingId),
  ]);
  const basis: VerifiedBasis | null = offer
    ? "offer"
    : tour
      ? "tour"
      : convo
        ? "conversation"
        : null;
  return {
    eligible: basis !== null,
    basis,
    isOwner: false,
    reason: basis
      ? null
      : "Reviews are open to people who toured this home, chatted with the owner (and got a reply), or rented it through Nestly.",
  };
}

/** Signed-in viewer: can they review, are they the owner, and their own review. */
export const getMyReviewContext = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: listingIdSchema }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await getAdminDb();
    const eligibility = await checkEligibility(db, context.userId, data.listingId);
    const { data: mine } = await db
      .from("listing_reviews")
      .select("*")
      .eq("listing_id", data.listingId)
      .eq("user_id", context.userId)
      .maybeSingle();
    const myReview = mine ? (await withReviewers(db, [mine as RawReview]))[0] : null;
    const editableUntil = myReview
      ? new Date(
          new Date(myReview.created_at).getTime() + REVIEW_EDIT_WINDOW_DAYS * 86400_000,
        ).toISOString()
      : null;
    return {
      eligibility,
      myReview,
      editableUntil,
      canEdit: editableUntil ? Date.now() < new Date(editableUntil).getTime() : false,
    };
  });

const rating = z.number().int().min(1).max(5);
const optRating = rating.nullable().optional();

const upsertSchema = z.object({
  listingId: listingIdSchema,
  rating,
  title: z.string().trim().max(100).optional().nullable(),
  body: z.string().trim().min(4, "Say a bit more").max(2000),
  ratingOwner: optRating,
  ratingAccuracy: optRating,
  ratingDeposit: optRating,
  ratingMaintenance: optRating,
  isPastTenant: z.boolean().default(false),
});

export const upsertMyReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => upsertSchema.parse(input))
  .handler(async ({ data, context }) => {
    await enforceRateLimit(`review:${context.userId}`, 10, 3600);
    const db = await getAdminDb();
    const elig = await checkEligibility(db, context.userId, data.listingId);
    if (!elig.eligible) throw new Error(elig.reason ?? "You can't review this listing yet.");

    const { data: existing, error: exErr } = await db
      .from("listing_reviews")
      .select("id, created_at")
      .eq("listing_id", data.listingId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (exErr && isMissingRelation(exErr)) throw new Error(FEATURE_UNAVAILABLE);
    const ex = existing as { id: string; created_at: string } | null;
    if (
      ex &&
      Date.now() - new Date(ex.created_at).getTime() > REVIEW_EDIT_WINDOW_DAYS * 86400_000
    ) {
      throw new Error(`Reviews can only be edited for ${REVIEW_EDIT_WINDOW_DAYS} days.`);
    }

    const base = {
      listing_id: data.listingId,
      user_id: context.userId,
      rating: data.rating,
      title: data.title?.trim() || null,
      body: data.body.trim(),
    };
    const full = {
      ...base,
      rating_owner: data.ratingOwner ?? null,
      rating_accuracy: data.ratingAccuracy ?? null,
      rating_maintenance: data.ratingMaintenance ?? null,
      rating_deposit: data.isPastTenant ? (data.ratingDeposit ?? null) : null,
      is_past_tenant: data.isPastTenant,
      verified_visit: elig.basis === "tour" || elig.basis === "offer",
      verified_basis: elig.basis,
    };

    const write = (payload: Record<string, unknown>) =>
      ex
        ? db.from("listing_reviews").update(payload).eq("id", ex.id)
        : db.from("listing_reviews").insert(payload);

    let { error } = await write(full);
    let structured = true;
    if (error && isMissingColumn(error)) {
      structured = false;
      ({ error } = await write(base));
    }
    if (error) {
      if (isMissingRelation(error)) throw new Error(FEATURE_UNAVAILABLE);
      throw new Error("Could not save your review. Please try again.");
    }
    return { ok: true as const, updated: Boolean(ex), structured };
  });

export const deleteMyReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: listingIdSchema }).parse(input))
  .handler(async ({ data, context }) => {
    const { error } = await asDb(context.supabase)
      .from("listing_reviews")
      .delete()
      .eq("listing_id", data.listingId)
      .eq("user_id", context.userId);
    if (error) throw new Error("Could not delete your review.");
    return { ok: true as const };
  });

/** Listing owner posts (or edits / removes) their single public reply. */
export const replyToReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ reviewId: z.string().uuid(), body: z.string().trim().max(1500) })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await enforceRateLimit(`review-reply:${context.userId}`, 20, 3600);
    const db = await getAdminDb();
    const { data: review, error } = await db
      .from("listing_reviews")
      .select("id, listing_id")
      .eq("id", data.reviewId)
      .maybeSingle();
    if (error || !review) throw new Error("Review not found.");
    const owner = await listingOwnerId(db, (review as { listing_id: string }).listing_id);
    if (!owner || owner !== context.userId) {
      throw new Error("Only the listing owner can reply to reviews.");
    }
    const text = data.body.trim();
    const { error: upErr } = await db
      .from("listing_reviews")
      .update({
        owner_reply: text || null,
        owner_reply_at: text ? new Date().toISOString() : null,
      })
      .eq("id", data.reviewId);
    if (upErr) {
      if (isMissingColumn(upErr) || isMissingRelation(upErr)) throw new Error(FEATURE_UNAVAILABLE);
      throw new Error("Could not save your reply.");
    }
    return { ok: true as const };
  });
