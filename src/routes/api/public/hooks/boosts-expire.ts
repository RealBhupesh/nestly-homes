import { createFileRoute } from "@tanstack/react-router";

// Daily featured-boost reconciliation (Vercel Cron, see vercel.json).
// Auth: `Authorization: Bearer ${CRON_SECRET}` (Vercel Cron sends it).
//
//   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/public/hooks/boosts-expire
//
// * Un-features listings whose boosts have all ended.
// * Features listings with an active boost that aren't featured yet (e.g.
//   referral rewards inserted straight into featured_boosts).
// * Listings featured by an admin with NO boost history are left untouched.

async function run(request: Request): Promise<Response> {
  const { isCronAuthorized, jsonResponse, getAdminDb } = await import("@/lib/money-db");
  if (!(await isCronAuthorized(request))) {
    if (!process.env.CRON_SECRET) console.error("[boosts-expire] CRON_SECRET is not set.");
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const { reconcileFeatured } = await import("@/lib/boosts.server");
  try {
    const db = await getAdminDb();
    const result = await reconcileFeatured(db);
    return jsonResponse({ ok: true, ...result });
  } catch (e) {
    console.error("[boosts-expire] failed:", (e as Error)?.message ?? e);
    return jsonResponse({ error: "Failed" }, 500);
  }
}

export const Route = createFileRoute("/api/public/hooks/boosts-expire")({
  server: {
    handlers: {
      GET: async ({ request }) => run(request),
      POST: async ({ request }) => run(request),
    },
  },
});
