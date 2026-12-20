// Server-only boost activation, shared by the checkout callback
// (verifyBoostPayment), the Razorpay webhook and other features (referrals).
//
// Featuring model:
//   * featured_boosts holds every featured window (paid / referral / admin).
//   * Activation inserts a window and sets listings.is_featured = true via the
//     service role (the listings_guard_featured trigger allows trusted requests).
//   * The daily boosts-expire cron unsets is_featured only for listings that
//     HAVE boost history and no active window. Listings an admin featured by
//     hand before boosts existed (no boost rows) are left untouched; to make an
//     admin feature expire, give it an 'admin' boost row instead.
import { chunk, fetchAllRows } from "@/lib/db-paging";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getBoostPlan } from "@/lib/pricing";
import { isMissingRelation } from "@/lib/money-db";

export interface PaymentRow {
  id: string;
  user_id: string;
  purpose: "boost" | "service";
  razorpay_order_id: string;
  razorpay_payment_id: string | null;
  amount_paise: number;
  currency: string;
  status: "created" | "paid" | "failed" | "refunded";
  metadata: {
    listingId?: string;
    planId?: string;
    days?: number;
    listingTitle?: string;
    failure?: string | null;
  };
  created_at: string;
  paid_at: string | null;
}

export interface BoostRow {
  id: string;
  listing_id: string;
  user_id: string;
  source: "paid" | "referral" | "admin";
  payment_id: string | null;
  starts_at: string;
  ends_at: string;
  created_at: string;
}

/**
 * Insert a featured window for a listing, stacking after any window that is
 * still running, then set listings.is_featured = true.
 * Returns the boost row (or the existing one when paymentId was already used).
 */
export async function activateFeaturedBoost(
  db: SupabaseClient,
  opts: {
    listingId: string;
    userId: string;
    days: number;
    source: BoostRow["source"];
    paymentId?: string | null;
  },
): Promise<BoostRow> {
  if (opts.paymentId) {
    const existing = await db
      .from("featured_boosts")
      .select("*")
      .eq("payment_id", opts.paymentId)
      .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      await setFeatured(db, opts.listingId, true);
      return existing.data as BoostRow;
    }
  }

  const now = new Date();
  const latest = await db
    .from("featured_boosts")
    .select("ends_at")
    .eq("listing_id", opts.listingId)
    .gt("ends_at", now.toISOString())
    .order("ends_at", { ascending: false })
    .limit(1);
  if (latest.error) throw latest.error;
  const lastEnd = (latest.data?.[0] as { ends_at?: string } | undefined)?.ends_at;
  const start = lastEnd && new Date(lastEnd) > now ? new Date(lastEnd) : now;
  const end = new Date(start.getTime() + opts.days * 24 * 3600_000);

  const ins = await db
    .from("featured_boosts")
    .insert({
      listing_id: opts.listingId,
      user_id: opts.userId,
      source: opts.source,
      payment_id: opts.paymentId ?? null,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
    })
    .select("*")
    .single();
  if (ins.error) {
    // Lost a race with the other activation path for the same payment.
    if (ins.error.code === "23505" && opts.paymentId) {
      const again = await db
        .from("featured_boosts")
        .select("*")
        .eq("payment_id", opts.paymentId)
        .single();
      if (again.error) throw again.error;
      await setFeatured(db, opts.listingId, true);
      return again.data as BoostRow;
    }
    throw ins.error;
  }
  await setFeatured(db, opts.listingId, true);
  return ins.data as BoostRow;
}

async function setFeatured(db: SupabaseClient, listingId: string, value: boolean) {
  const { error } = await db.from("listings").update({ is_featured: value }).eq("id", listingId);
  if (error) console.error("[boosts] could not set is_featured:", error.message);
}

/**
 * Mark a payment paid (idempotent) and make sure its boost exists.
 * Safe to call from both the checkout callback and the webhook.
 */
export async function settleBoostPayment(
  db: SupabaseClient,
  payment: PaymentRow,
  razorpayPaymentId: string,
): Promise<{ boost: BoostRow | null }> {
  if (payment.status !== "paid") {
    const upd = await db
      .from("payments")
      .update({
        status: "paid",
        razorpay_payment_id: razorpayPaymentId,
        paid_at: new Date().toISOString(),
      })
      .eq("id", payment.id)
      .neq("status", "refunded");
    if (upd.error) throw upd.error;
  }
  if (payment.purpose !== "boost") return { boost: null };
  const listingId = payment.metadata?.listingId;
  const plan = payment.metadata?.planId ? getBoostPlan(payment.metadata.planId) : undefined;
  const days = Number(payment.metadata?.days) || plan?.days;
  if (!listingId || !days) {
    console.error("[boosts] payment missing listing/plan metadata", payment.id);
    return { boost: null };
  }
  const boost = await activateFeaturedBoost(db, {
    listingId,
    userId: payment.user_id,
    days,
    source: "paid",
    paymentId: payment.id,
  });
  return { boost };
}

/**
 * Reconcile listings.is_featured with featured_boosts:
 *   * active window, not featured            → feature it (catches referral boosts)
 *   * featured, has boost history, none active → un-feature
 *   * featured, no boost history at all        → leave alone (manual admin feature)
 */
export async function reconcileFeatured(
  db: SupabaseClient,
): Promise<{ unavailable?: true; featured: number; unfeatured: number; skipped: number }> {
  const nowIso = new Date().toISOString();
  const active = await fetchAllRows<{ listing_id: string }>(
    (from, to) =>
      db
        .from("featured_boosts")
        .select("listing_id")
        .gt("ends_at", nowIso)
        .lte("starts_at", nowIso)
        .order("id", { ascending: true })
        .range(from, to),
    { label: "active boosts" },
  );
  if (active.error) {
    if (isMissingRelation(active.error))
      return { unavailable: true, featured: 0, unfeatured: 0, skipped: 0 };
    throw active.error;
  }
  const activeIds = new Set(active.data.map((r) => r.listing_id));

  let featured = 0;
  if (activeIds.size) {
    // Chunk .in() lists so the request URL stays short.
    for (const part of chunk([...activeIds], 200)) {
      const toFeature = await db
        .from("listings")
        .select("id")
        .in("id", part)
        .eq("is_featured", false);
      if (toFeature.error) throw toFeature.error;
      const ids = (toFeature.data ?? []).map((r) => (r as { id: string }).id);
      if (ids.length) {
        const u = await db.from("listings").update({ is_featured: true }).in("id", ids);
        if (u.error) throw u.error;
        featured += ids.length;
      }
    }
  }

  const currentlyFeatured = await fetchAllRows<{ id: string }>(
    (from, to) =>
      db
        .from("listings")
        .select("id")
        .eq("is_featured", true)
        .order("id", { ascending: true })
        .range(from, to),
    { label: "featured listings" },
  );
  if (currentlyFeatured.error) throw currentlyFeatured.error;
  const candidates = currentlyFeatured.data.map((r) => r.id).filter((id) => !activeIds.has(id));

  let unfeatured = 0;
  let skipped = 0;
  if (candidates.length) {
    const withHistory = new Set<string>();
    for (const part of chunk(candidates, 200)) {
      const hist = await fetchAllRows<{ listing_id: string }>(
        (from, to) =>
          db
            .from("featured_boosts")
            .select("listing_id")
            .in("listing_id", part)
            .order("id", { ascending: true })
            .range(from, to),
        { label: "boost history" },
      );
      if (hist.error) throw hist.error;
      for (const r of hist.data) withHistory.add(r.listing_id);
    }
    const expire = candidates.filter((id) => withHistory.has(id));
    skipped = candidates.length - expire.length;
    for (const part of chunk(expire, 200)) {
      const u = await db.from("listings").update({ is_featured: false }).in("id", part);
      if (u.error) throw u.error;
      unfeatured += part.length;
    }
  }
  return { featured, unfeatured, skipped };
}
