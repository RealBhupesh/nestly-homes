import { createFileRoute } from "@tanstack/react-router";

// Daily offer expiry (Vercel Cron, see vercel.json).
// Auth: `Authorization: Bearer ${CRON_SECRET}` (Vercel Cron sends it).
//
//   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/public/hooks/offers-expire
//
// Pending offers older than OFFER_TTL_DAYS are marked "expired". The inbox
// also expires them lazily when a thread is opened; this cron keeps the
// status correct for threads nobody opens (dashboards, counts, analytics).

async function run(request: Request): Promise<Response> {
  const { isCronAuthorized, jsonResponse, getAdminDb, isMissingRelation } =
    await import("@/lib/money-db");
  if (!(await isCronAuthorized(request))) {
    if (!process.env.CRON_SECRET) console.error("[offers-expire] CRON_SECRET is not set.");
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const { OFFER_TTL_DAYS } = await import("@/lib/offers.functions");
  try {
    const db = await getAdminDb();
    const now = new Date();
    const cutoff = new Date(now.getTime() - OFFER_TTL_DAYS * 86_400_000).toISOString();
    const { data, error } = await db
      .from("offers")
      .update({ status: "expired", responded_at: now.toISOString() })
      .eq("status", "pending")
      .lt("created_at", cutoff)
      .select("id");
    if (error) {
      if (isMissingRelation(error)) return jsonResponse({ ok: true, expired: 0, skipped: true });
      throw error;
    }
    return jsonResponse({ ok: true, expired: data?.length ?? 0 });
  } catch (e) {
    console.error("[offers-expire] failed:", (e as Error)?.message ?? e);
    return jsonResponse({ error: "Failed" }, 500);
  }
}

export const Route = createFileRoute("/api/public/hooks/offers-expire")({
  server: {
    handlers: {
      GET: async ({ request }) => run(request),
      POST: async ({ request }) => run(request),
    },
  },
});
