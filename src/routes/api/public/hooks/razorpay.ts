import { createFileRoute } from "@tanstack/react-router";

// Razorpay webhook. Configure in Razorpay Dashboard → Settings → Webhooks:
//   URL:    https://<site>/api/public/hooks/razorpay
//   Secret: RAZORPAY_WEBHOOK_SECRET
//   Events: payment.captured, payment.failed, order.paid
//
// Verifies X-Razorpay-Signature = HMAC-SHA256(raw body, webhook secret) in
// constant time. Idempotent: replays and races with the checkout callback are
// harmless (featured_boosts.payment_id is unique, status updates are guarded).

interface RzpPaymentEntity {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: string;
  error_description?: string | null;
}

interface RzpEvent {
  event: string;
  payload?: {
    payment?: { entity?: RzpPaymentEntity };
    order?: { entity?: { id: string; amount: number; status: string } };
  };
}

async function handle(request: Request): Promise<Response> {
  const { jsonResponse, getAdminDb, isMissingRelation } = await import("@/lib/money-db");
  const { razorpayEnv, verifyWebhookSignature } = await import("@/lib/razorpay");
  const env = razorpayEnv();
  if (!env?.webhookSecret) {
    console.error("[razorpay-webhook] RAZORPAY_WEBHOOK_SECRET not configured");
    return jsonResponse({ error: "Not configured" }, 503);
  }

  const raw = await request.text();
  if (raw.length > 512_000) return jsonResponse({ error: "Too large" }, 413);
  const ok = await verifyWebhookSignature({
    rawBody: raw,
    signature: request.headers.get("x-razorpay-signature"),
    webhookSecret: env.webhookSecret,
  });
  if (!ok) return jsonResponse({ error: "Invalid signature" }, 401);

  let evt: RzpEvent;
  try {
    evt = JSON.parse(raw) as RzpEvent;
  } catch {
    return jsonResponse({ error: "Bad JSON" }, 400);
  }

  const payment = evt.payload?.payment?.entity;
  const orderId = payment?.order_id ?? evt.payload?.order?.entity?.id ?? null;
  if (!orderId) return jsonResponse({ ok: true, ignored: "no order" });

  const db = await getAdminDb();
  const { data: row, error } = await db
    .from("payments")
    .select("*")
    .eq("razorpay_order_id", orderId)
    .maybeSingle();
  if (error) {
    if (isMissingRelation(error)) return jsonResponse({ ok: true, ignored: "tables missing" });
    console.error("[razorpay-webhook] lookup failed:", error.message);
    return jsonResponse({ error: "Lookup failed" }, 500); // Razorpay retries
  }
  if (!row) return jsonResponse({ ok: true, ignored: "unknown order" });
  const { settleBoostPayment } = await import("@/lib/boosts.server");
  type PaymentRow = import("@/lib/boosts.server").PaymentRow;
  const p = row as PaymentRow;

  try {
    if (evt.event === "payment.captured" || evt.event === "order.paid") {
      if (!payment?.id) return jsonResponse({ ok: true, ignored: "no payment entity" });
      if (payment.amount !== p.amount_paise || (payment.currency ?? "INR") !== p.currency) {
        console.error("[razorpay-webhook] amount mismatch for order", orderId);
        return jsonResponse({ ok: true, ignored: "amount mismatch" });
      }
      await settleBoostPayment(db, p, payment.id);
      return jsonResponse({ ok: true, settled: true });
    }
    if (evt.event === "payment.failed") {
      // Only mark failed if nothing succeeded on this order (customers can retry).
      if (p.status === "created") {
        await db
          .from("payments")
          .update({
            status: "failed",
            razorpay_payment_id: payment?.id ?? null,
            metadata: { ...p.metadata, failure: payment?.error_description ?? null },
          })
          .eq("id", p.id)
          .eq("status", "created");
      }
      return jsonResponse({ ok: true, failed: true });
    }
    return jsonResponse({ ok: true, ignored: evt.event });
  } catch (e) {
    console.error("[razorpay-webhook] processing failed:", (e as Error)?.message ?? e);
    return jsonResponse({ error: "Processing failed" }, 500);
  }
}

export const Route = createFileRoute("/api/public/hooks/razorpay")({
  server: {
    handlers: {
      POST: async ({ request }) => handle(request),
    },
  },
});
