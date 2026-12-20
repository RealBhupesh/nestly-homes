import { fetchAllRows } from "@/lib/db-paging";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin, dbError, getAdminDb, isMissingRelation, logAudit } from "@/lib/money-db";
import type { BoostRow, PaymentRow } from "@/lib/boosts.server";

// Admin overview of Razorpay payments and featured boosts, plus staff-granted
// ('admin') boosts.

export interface AdminPaymentsOverview {
  unavailable: boolean;
  totals: { paidCount: number; paidPaise: number; failedCount: number; createdCount: number };
  payments: (PaymentRow & { user_name: string | null })[];
  activeBoosts: (BoostRow & { listing_title: string | null })[];
}

export const getAdminPaymentsOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ status: z.enum(["all", "created", "paid", "failed", "refunded"]).default("all") })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<AdminPaymentsOverview> => {
    await assertAdmin(context);
    const db = await getAdminDb();
    let q = db.from("payments").select("*").order("created_at", { ascending: false }).limit(300);
    if (data.status !== "all") q = q.eq("status", data.status);
    const [p, b, all] = await Promise.all([
      q,
      db
        .from("featured_boosts")
        .select("*")
        .gt("ends_at", new Date().toISOString())
        .order("ends_at", { ascending: true })
        .limit(300),
      fetchAllRows<{ status: string; amount_paise: number }>(
        (from, to) =>
          db
            .from("payments")
            .select("status, amount_paise")
            .order("id", { ascending: true })
            .range(from, to),
        { max: 200_000, label: "payments totals" },
      ),
    ]);
    const err = p.error ?? b.error ?? all.error;
    if (err) {
      if (isMissingRelation(err))
        return {
          unavailable: true,
          totals: { paidCount: 0, paidPaise: 0, failedCount: 0, createdCount: 0 },
          payments: [],
          activeBoosts: [],
        };
      throw dbError(err);
    }
    const payments = (p.data ?? []) as PaymentRow[];
    const boosts = (b.data ?? []) as BoostRow[];
    const totals = { paidCount: 0, paidPaise: 0, failedCount: 0, createdCount: 0 };
    for (const r of all.data) {
      if (r.status === "paid") {
        totals.paidCount++;
        totals.paidPaise += r.amount_paise;
      } else if (r.status === "failed") totals.failedCount++;
      else if (r.status === "created") totals.createdCount++;
    }
    const userIds = [...new Set(payments.map((x) => x.user_id))];
    const listingIds = [...new Set(boosts.map((x) => x.listing_id))];
    const [profiles, listings] = await Promise.all([
      userIds.length
        ? db.from("profiles").select("id, display_name").in("id", userIds)
        : Promise.resolve({ data: [] }),
      listingIds.length
        ? db.from("listings").select("id, title").in("id", listingIds)
        : Promise.resolve({ data: [] }),
    ]);
    const nameBy = new Map(
      ((profiles.data ?? []) as { id: string; display_name: string | null }[]).map((x) => [
        x.id,
        x.display_name,
      ]),
    );
    const titleBy = new Map(
      ((listings.data ?? []) as { id: string; title: string }[]).map((x) => [x.id, x.title]),
    );
    return {
      unavailable: false,
      totals,
      payments: payments.map((x) => ({ ...x, user_name: nameBy.get(x.user_id) ?? null })),
      activeBoosts: boosts.map((x) => ({ ...x, listing_title: titleBy.get(x.listing_id) ?? null })),
    };
  });

/** Staff-granted feature window (source 'admin'); expires like any boost. */
export const grantAdminBoost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ listingId: z.string().uuid(), days: z.number().int().min(1).max(365) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const db = await getAdminDb();
    const { data: l, error } = await db
      .from("listings")
      .select("id, owner_id")
      .eq("id", data.listingId)
      .maybeSingle();
    if (error || !l) throw new Error("Listing not found.");
    const { activateFeaturedBoost } = await import("@/lib/boosts.server");
    try {
      const boost = await activateFeaturedBoost(db, {
        listingId: data.listingId,
        userId: (l as { owner_id: string }).owner_id,
        days: data.days,
        source: "admin",
      });
      await logAudit(db, context.userId, "boost.grant", "listing", data.listingId, {
        days: data.days,
        boost_id: boost.id,
      });
      return { ok: true, endsAt: boost.ends_at };
    } catch (e) {
      throw dbError(e as { code?: string; message?: string }, "Couldn't grant the boost.");
    }
  });

/** End a boost early (e.g. after a refund issued in the Razorpay dashboard). */
export const endBoostAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ boostId: z.string().uuid(), markRefunded: z.boolean().default(false) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const db = await getAdminDb();
    const { data: b, error } = await db
      .from("featured_boosts")
      .select("*")
      .eq("id", data.boostId)
      .maybeSingle();
    if (error) throw dbError(error);
    if (!b) throw new Error("Boost not found.");
    const boost = b as BoostRow;
    const now = new Date();
    // ends_at must stay > starts_at (CHECK); a future-start boost is shortened to 1 minute.
    const start = new Date(boost.starts_at);
    const end = start > now ? new Date(start.getTime() + 60_000) : now;
    const u = await db
      .from("featured_boosts")
      .update({ ends_at: end.toISOString() })
      .eq("id", boost.id);
    if (u.error) throw dbError(u.error);
    if (data.markRefunded && boost.payment_id) {
      await db.from("payments").update({ status: "refunded" }).eq("id", boost.payment_id);
    }
    const { reconcileFeatured } = await import("@/lib/boosts.server");
    await reconcileFeatured(db).catch(() => undefined);
    await logAudit(db, context.userId, "boost.end", "featured_boost", boost.id, {
      refunded: data.markRefunded,
    });
    return { ok: true };
  });
