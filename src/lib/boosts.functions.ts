import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { BOOST_PLAN_IDS, getBoostPlan } from "@/lib/pricing";
import { dbError, getAdminDb, isMissingRelation, FEATURE_UNAVAILABLE_MSG } from "@/lib/money-db";
import type { BoostRow, PaymentRow } from "@/lib/boosts.server";

// Featured-listing boosts paid via Razorpay. See boosts.server.ts for the
// activation model and src/routes/api/public/hooks/razorpay.ts for the webhook.

export interface BoostableListing {
  id: string;
  title: string;
  city: string;
  status: string;
  is_featured: boolean;
  activeUntil: string | null;
}

export interface BoostOverview {
  paymentsEnabled: boolean;
  unavailable: boolean;
  listings: BoostableListing[];
  payments: PaymentRow[];
  boosts: (BoostRow & { listing_title: string | null })[];
}

export const getBoostOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BoostOverview> => {
    const { razorpayEnv } = await import("@/lib/razorpay");
    const paymentsEnabled = Boolean(razorpayEnv());
    const db = await getAdminDb();

    const { data: lrows, error: lerr } = await db
      .from("listings")
      .select("id, title, city, status, is_featured")
      .eq("owner_id", context.userId)
      .order("updated_at", { ascending: false })
      .limit(200);
    if (lerr) throw new Error("Couldn't load your listings.");
    const listingRows = (lrows ?? []) as Omit<BoostableListing, "activeUntil">[];
    const titleBy = new Map(listingRows.map((l) => [l.id, l.title]));

    const [p, b] = await Promise.all([
      db
        .from("payments")
        .select("*")
        .eq("user_id", context.userId)
        .eq("purpose", "boost")
        .order("created_at", { ascending: false })
        .limit(100),
      listingRows.length
        ? db
            .from("featured_boosts")
            .select("*")
            .in(
              "listing_id",
              listingRows.map((l) => l.id),
            )
            .order("ends_at", { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (p.error || b.error) {
      const err = p.error ?? b.error;
      if (isMissingRelation(err)) {
        return {
          paymentsEnabled,
          unavailable: true,
          listings: listingRows.map((l) => ({ ...l, activeUntil: null })),
          payments: [],
          boosts: [],
        };
      }
      throw dbError(err!);
    }
    const boosts = (b.data ?? []) as BoostRow[];
    const now = Date.now();
    const activeUntil = new Map<string, string>();
    for (const x of boosts) {
      if (new Date(x.ends_at).getTime() > now) {
        const cur = activeUntil.get(x.listing_id);
        if (!cur || cur < x.ends_at) activeUntil.set(x.listing_id, x.ends_at);
      }
    }
    return {
      paymentsEnabled,
      unavailable: false,
      listings: listingRows.map((l) => ({ ...l, activeUntil: activeUntil.get(l.id) ?? null })),
      payments: (p.data ?? []) as PaymentRow[],
      boosts: boosts.map((x) => ({ ...x, listing_title: titleBy.get(x.listing_id) ?? null })),
    };
  });

export interface CreatedOrder {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: "INR";
  description: string;
  prefillEmail: string | null;
}

export const createBoostOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ listingId: z.string().uuid(), planId: z.enum(BOOST_PLAN_IDS) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<CreatedOrder> => {
    const { razorpayEnv, createRazorpayOrder } = await import("@/lib/razorpay");
    const env = razorpayEnv();
    if (!env) throw new Error("Payments aren't enabled yet.");
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`boost-order:${context.userId}`, 10, 3600);

    const plan = getBoostPlan(data.planId);
    if (!plan) throw new Error("Unknown plan.");
    const db = await getAdminDb();

    const { data: listing, error } = await db
      .from("listings")
      .select("id, title, owner_id, status")
      .eq("id", data.listingId)
      .maybeSingle();
    if (error) throw new Error("Couldn't load that listing.");
    const l = listing as { id: string; title: string; owner_id: string; status: string } | null;
    if (!l || l.owner_id !== context.userId)
      throw new Error("You can only boost your own listings.");
    if (l.status !== "published") throw new Error("Publish the listing before boosting it.");

    // Make sure the table exists before charging anyone.
    const probe = await db.from("payments").select("id", { head: true, count: "exact" }).limit(1);
    if (probe.error) {
      if (isMissingRelation(probe.error)) throw new Error(FEATURE_UNAVAILABLE_MSG);
      throw dbError(probe.error);
    }

    const order = await createRazorpayOrder(env, {
      amount: plan.amountPaise,
      currency: "INR",
      receipt: `boost_${Date.now().toString(36)}`.slice(0, 40),
      notes: { purpose: "boost", listing_id: l.id, plan_id: plan.id, user_id: context.userId },
    });
    if (order.amount !== plan.amountPaise) throw new Error("Payment amount mismatch.");

    const ins = await db.from("payments").insert({
      user_id: context.userId,
      purpose: "boost",
      razorpay_order_id: order.id,
      amount_paise: plan.amountPaise,
      currency: "INR",
      status: "created",
      metadata: { listingId: l.id, listingTitle: l.title, planId: plan.id, days: plan.days },
    });
    if (ins.error) throw dbError(ins.error, "Couldn't start the payment.");

    const email = (context.claims as { email?: string } | undefined)?.email ?? null;
    return {
      keyId: env.keyId,
      orderId: order.id,
      amountPaise: plan.amountPaise,
      currency: "INR",
      description: `${plan.label}: ${l.title}`.slice(0, 250),
      prefillEmail: email,
    };
  });

export const verifyBoostPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        orderId: z.string().min(5).max(64),
        paymentId: z.string().min(5).max(64),
        signature: z.string().min(16).max(256),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { razorpayEnv, verifyPaymentSignature } = await import("@/lib/razorpay");
    const env = razorpayEnv();
    if (!env) throw new Error("Payments aren't enabled yet.");
    const ok = await verifyPaymentSignature({
      orderId: data.orderId,
      paymentId: data.paymentId,
      signature: data.signature,
      keySecret: env.keySecret,
    });
    if (!ok)
      throw new Error("We couldn't verify this payment. If you were charged, contact support.");

    const db = await getAdminDb();
    const { data: row, error } = await db
      .from("payments")
      .select("*")
      .eq("razorpay_order_id", data.orderId)
      .maybeSingle();
    if (error) throw dbError(error);
    const payment = row as PaymentRow | null;
    if (!payment || payment.user_id !== context.userId) throw new Error("Payment not found.");

    const { settleBoostPayment } = await import("@/lib/boosts.server");
    try {
      const { boost } = await settleBoostPayment(db, payment, data.paymentId);
      return { ok: true as const, endsAt: boost?.ends_at ?? null };
    } catch (e) {
      console.error("[boosts] settle failed:", (e as Error)?.message ?? e);
      throw new Error(
        "Payment received, but activating the boost failed. It will be retried automatically; contact support if it isn't live within an hour.",
      );
    }
  });

/** A single payment for the printable receipt (own payments, or any for admins). */
export const getPaymentReceipt = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ paymentId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await getAdminDb();
    const { data: row, error } = await db
      .from("payments")
      .select("*")
      .eq("id", data.paymentId)
      .maybeSingle();
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true as const, payment: null };
      throw dbError(error);
    }
    const payment = row as PaymentRow | null;
    if (!payment) throw new Error("Receipt not found.");
    if (payment.user_id !== context.userId) {
      const { assertAdmin } = await import("@/lib/money-db");
      await assertAdmin(context);
    }
    const boost = await db
      .from("featured_boosts")
      .select("starts_at, ends_at")
      .eq("payment_id", payment.id)
      .maybeSingle();
    const email = (context.claims as { email?: string } | undefined)?.email ?? null;
    return {
      unavailable: false as const,
      payment,
      boost: (boost.data as { starts_at: string; ends_at: string } | null) ?? null,
      payerEmail: payment.user_id === context.userId ? email : null,
    };
  });
