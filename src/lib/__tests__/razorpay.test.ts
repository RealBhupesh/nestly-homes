import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hmacSha256Hex,
  timingSafeEqualStr,
  verifyPaymentSignature,
  verifyWebhookSignature,
} from "@/lib/razorpay";

const nodeHmac = (secret: string, msg: string) =>
  createHmac("sha256", secret).update(msg).digest("hex");

describe("hmacSha256Hex", () => {
  it("matches Node's HMAC-SHA256", async () => {
    expect(await hmacSha256Hex("s3cret", "hello")).toBe(nodeHmac("s3cret", "hello"));
  });
  it("handles unicode", async () => {
    expect(await hmacSha256Hex("k", "₹199 boost")).toBe(nodeHmac("k", "₹199 boost"));
  });
});

describe("timingSafeEqualStr", () => {
  it("compares equal and unequal strings", () => {
    expect(timingSafeEqualStr("abc", "abc")).toBe(true);
    expect(timingSafeEqualStr("abc", "abd")).toBe(false);
    expect(timingSafeEqualStr("abc", "abcd")).toBe(false);
    expect(timingSafeEqualStr("", "")).toBe(true);
  });
});

describe("verifyPaymentSignature", () => {
  const keySecret = "test_key_secret";
  const orderId = "order_N1a2b3c4";
  const paymentId = "pay_Z9y8x7w6";
  const good = nodeHmac(keySecret, `${orderId}|${paymentId}`);

  it("accepts a valid signature", async () => {
    expect(await verifyPaymentSignature({ orderId, paymentId, signature: good, keySecret })).toBe(
      true,
    );
  });
  it("accepts uppercase hex", async () => {
    expect(
      await verifyPaymentSignature({
        orderId,
        paymentId,
        signature: good.toUpperCase(),
        keySecret,
      }),
    ).toBe(true);
  });
  it("rejects a tampered payment id", async () => {
    expect(
      await verifyPaymentSignature({ orderId, paymentId: "pay_other", signature: good, keySecret }),
    ).toBe(false);
  });
  it("rejects the wrong secret", async () => {
    expect(
      await verifyPaymentSignature({ orderId, paymentId, signature: good, keySecret: "nope" }),
    ).toBe(false);
  });
  it("rejects empty inputs", async () => {
    expect(await verifyPaymentSignature({ orderId, paymentId, signature: "", keySecret })).toBe(
      false,
    );
    expect(
      await verifyPaymentSignature({ orderId, paymentId, signature: good, keySecret: "" }),
    ).toBe(false);
  });
});

describe("verifyWebhookSignature", () => {
  const webhookSecret = "whsec_123";
  const rawBody = JSON.stringify({ event: "payment.captured", payload: { a: 1 } });
  const sig = nodeHmac(webhookSecret, rawBody);

  it("accepts the exact raw body", async () => {
    expect(await verifyWebhookSignature({ rawBody, signature: sig, webhookSecret })).toBe(true);
  });
  it("rejects a re-serialised / modified body", async () => {
    expect(
      await verifyWebhookSignature({ rawBody: rawBody + " ", signature: sig, webhookSecret }),
    ).toBe(false);
  });
  it("rejects a missing header", async () => {
    expect(await verifyWebhookSignature({ rawBody, signature: null, webhookSecret })).toBe(false);
  });
});
