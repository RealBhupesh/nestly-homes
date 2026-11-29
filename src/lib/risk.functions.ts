import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { UUID_RE, assertAdmin, getAdminDb, isMissingRelation, logAudit } from "@/lib/trust-db";

// Admin review of scam/risk flags (public.risk_flags).

export const RISK_STATUSES = ["open", "reviewed", "actioned", "dismissed"] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];
export type RiskTargetType = "listing" | "message" | "user";

export interface RiskFlagRow {
  id: string;
  target_type: RiskTargetType;
  target_id: string;
  score: number;
  reasons: string[];
  user_id: string | null;
  status: RiskStatus;
  source: string;
  note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface AdminRiskFlag extends RiskFlagRow {
  user_name: string | null;
  /** Listing title (listing flags) or message excerpt (message flags). */
  target_label: string | null;
  /** Listing the flag relates to (listing itself, or a message's conversation listing). */
  listing_id: string | null;
  listing_status: string | null;
}

export const listRiskFlags = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        status: z.enum([...RISK_STATUSES, "all"] as [string, ...string[]]).default("open"),
        limit: z.number().int().min(1).max(200).default(100),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ flags: AdminRiskFlag[]; available: boolean }> => {
    await assertAdmin(context);
    const db = await getAdminDb();
    let q = db
      .from("risk_flags")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) {
      if (isMissingRelation(error)) return { flags: [], available: false };
      throw new Error(error.message);
    }
    const flags = (rows ?? []) as RiskFlagRow[];

    const userIds = [...new Set(flags.map((f) => f.user_id).filter(Boolean) as string[])];
    const listingIds = [
      ...new Set(
        flags
          .filter((f) => f.target_type === "listing" && UUID_RE.test(f.target_id))
          .map((f) => f.target_id),
      ),
    ];
    const messageIds = [
      ...new Set(
        flags
          .filter((f) => f.target_type === "message" && UUID_RE.test(f.target_id))
          .map((f) => f.target_id),
      ),
    ];

    const [profiles, messages] = await Promise.all([
      userIds.length
        ? db.from("profiles").select("id, display_name").in("id", userIds)
        : Promise.resolve({ data: [] as unknown[] }),
      messageIds.length
        ? db.from("messages").select("id, body, conversation_id").in("id", messageIds)
        : Promise.resolve({ data: [] as unknown[] }),
    ]);
    const msgRows = (messages.data ?? []) as {
      id: string;
      body: string;
      conversation_id: string;
    }[];
    const convIds = [...new Set(msgRows.map((m) => m.conversation_id))];
    const convs = convIds.length
      ? await db.from("conversations").select("id, listing_id").in("id", convIds)
      : { data: [] as unknown[] };
    const convListing = new Map(
      ((convs.data ?? []) as { id: string; listing_id: string }[]).map((c) => [c.id, c.listing_id]),
    );
    const msgBy = new Map(
      msgRows.map((m) => [
        m.id,
        { label: m.body.slice(0, 200), listingId: convListing.get(m.conversation_id) ?? null },
      ]),
    );
    const allListingIds = [
      ...new Set([
        ...listingIds,
        ...[...msgBy.values()]
          .map((m) => m.listingId)
          .filter((x): x is string => Boolean(x && UUID_RE.test(x))),
      ]),
    ];
    const listings = allListingIds.length
      ? await db.from("listings").select("id, title, status").in("id", allListingIds)
      : { data: [] as unknown[] };
    const listingBy = new Map(
      ((listings.data ?? []) as { id: string; title: string; status: string }[]).map((l) => [
        l.id,
        l,
      ]),
    );
    const nameBy = new Map(
      ((profiles.data ?? []) as { id: string; display_name: string | null }[]).map((p) => [
        p.id,
        p.display_name,
      ]),
    );

    return {
      available: true,
      flags: flags.map((f) => {
        const listingId =
          f.target_type === "listing"
            ? f.target_id
            : f.target_type === "message"
              ? (msgBy.get(f.target_id)?.listingId ?? null)
              : null;
        const listing = listingId ? listingBy.get(listingId) : undefined;
        return {
          ...f,
          reasons: f.reasons ?? [],
          user_name: f.user_id ? (nameBy.get(f.user_id) ?? null) : null,
          target_label:
            f.target_type === "listing"
              ? (listing?.title ?? null)
              : f.target_type === "message"
                ? (msgBy.get(f.target_id)?.label ?? null)
                : null,
          listing_id: listingId,
          listing_status: listing?.status ?? null,
        };
      }),
    };
  });

export const updateRiskFlag = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(RISK_STATUSES).optional(),
        note: z.string().trim().max(1000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const db = await getAdminDb();
    const patch: Record<string, unknown> = {
      reviewed_by: context.userId,
      reviewed_at: new Date().toISOString(),
    };
    if (data.status) patch.status = data.status;
    if (data.note !== undefined) patch.note = data.note || null;
    const { error } = await db.from("risk_flags").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    await logAudit(context.userId, "risk_flag.update", "risk_flag", data.id, {
      status: data.status,
      note: data.note ? true : undefined,
    });
    return { ok: true as const };
  });

/** Unpublish (→ draft) the listing a flag points to, and mark the flag actioned. */
export const unpublishFlaggedListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ flagId: z.string().uuid(), listingId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const db = await getAdminDb();
    const { error } = await db
      .from("listings")
      .update({ status: "draft" })
      .eq("id", data.listingId);
    if (error) throw new Error(error.message);
    await db
      .from("risk_flags")
      .update({
        status: "actioned",
        reviewed_by: context.userId,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", data.flagId);
    await logAudit(context.userId, "listing.unpublish_risk", "listing", data.listingId, {
      flag_id: data.flagId,
    });
    return { ok: true as const };
  });
