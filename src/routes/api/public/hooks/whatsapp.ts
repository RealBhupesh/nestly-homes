import { createFileRoute } from "@tanstack/react-router";

// WhatsApp Cloud API webhook (Meta → Nestly).
//   GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  → echoes challenge
//   POST signed (X-Hub-Signature-256) message notifications → draft listings
// Entirely inert (404) unless WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET,
// WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are all set.
// See src/lib/whatsapp-inbound.server.ts for the processing logic.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const MAX_BODY_BYTES = 512 * 1024;

export const Route = createFileRoute("/api/public/hooks/whatsapp")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const wa = await import("@/lib/whatsapp-inbound.server");
        if (!wa.isWhatsAppInboundConfigured()) return json({ error: "Not found" }, 404);
        const url = new URL(request.url);
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge") ?? "";
        if (mode === "subscribe" && (await wa.verifyHandshakeToken(token))) {
          return new Response(challenge.slice(0, 200), {
            status: 200,
            headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
          });
        }
        return json({ error: "Forbidden" }, 403);
      },
      POST: async ({ request }) => {
        const wa = await import("@/lib/whatsapp-inbound.server");
        if (!wa.isWhatsAppInboundConfigured()) return json({ error: "Not found" }, 404);

        const len = Number(request.headers.get("content-length") ?? 0);
        if (len > MAX_BODY_BYTES) return json({ error: "Too large" }, 413);
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) return json({ error: "Too large" }, 413);

        if (!(await wa.verifySignature(raw, request.headers.get("x-hub-signature-256")))) {
          return json({ error: "Invalid signature" }, 401);
        }

        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return json({ error: "Bad JSON" }, 400);
        }

        try {
          const summary = await wa.processInbound(
            payload as Parameters<typeof wa.processInbound>[0],
          );
          return json({ ok: true, ...summary });
        } catch (err) {
          // Still 200: Meta retries non-2xx aggressively, and every message is
          // audited/idempotent on our side.
          console.error("[whatsapp] webhook failed:", (err as Error).message);
          return json({ ok: false });
        }
      },
    },
  },
});
