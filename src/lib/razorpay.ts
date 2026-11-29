// Razorpay signature helpers (Web Crypto only, so they run in Node, edge and tests).
//
// * Checkout callback: signature = HMAC_SHA256(`${order_id}|${payment_id}`, KEY_SECRET)
// * Webhooks:          X-Razorpay-Signature = HMAC_SHA256(rawBody, WEBHOOK_SECRET)
// Both are lowercase hex. Comparisons are constant-time.

const enc = new TextEncoder();

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time string comparison (time depends only on the longer length). */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function verifyPaymentSignature(opts: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): Promise<boolean> {
  if (!opts.orderId || !opts.paymentId || !opts.signature || !opts.keySecret) return false;
  const expected = await hmacSha256Hex(opts.keySecret, `${opts.orderId}|${opts.paymentId}`);
  return timingSafeEqualStr(expected, opts.signature.trim().toLowerCase());
}

export async function verifyWebhookSignature(opts: {
  rawBody: string;
  signature: string | null | undefined;
  webhookSecret: string;
}): Promise<boolean> {
  if (!opts.signature || !opts.webhookSecret) return false;
  const expected = await hmacSha256Hex(opts.webhookSecret, opts.rawBody);
  return timingSafeEqualStr(expected, opts.signature.trim().toLowerCase());
}

export interface RazorpayEnv {
  keyId: string;
  keySecret: string;
  webhookSecret?: string;
}

/** Server-only: reads RAZORPAY_* env vars. Returns null when payments aren't configured. */
export function razorpayEnv(): RazorpayEnv | null {
  if (typeof process === "undefined" || !process.env) return null;
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined;
  return { keyId, keySecret, webhookSecret };
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string;
}

/** Create an order via the Razorpay Orders API (Basic auth). Throws on failure. */
export async function createRazorpayOrder(
  env: RazorpayEnv,
  body: { amount: number; currency: "INR"; receipt: string; notes?: Record<string, string> },
): Promise<RazorpayOrder> {
  const auth = btoa(`${env.keyId}:${env.keySecret}`);
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    console.error(`[razorpay] order create failed: ${res.status} ${detail}`);
    throw new Error("Couldn't start the payment. Please try again in a minute.");
  }
  return (await res.json()) as RazorpayOrder;
}
