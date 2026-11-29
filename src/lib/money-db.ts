// Shared helpers for MONEY server code (boosts, rent, services).
import type { SupabaseClient } from "@supabase/supabase-js";

export const FEATURE_UNAVAILABLE_MSG = "This feature is being switched on — check back soon.";

/** True for PostgREST / Postgres "table not there yet" errors. */
export function isMissingRelation(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  const msg = err.message ?? "";
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /does not exist/i.test(msg) ||
    /Could not find the table/i.test(msg) ||
    /schema cache/i.test(msg)
  );
}

/** Throw a friendly error for a DB error (missing table → "switching on"). */
export function dbError(
  err: { code?: string; message?: string },
  fallback = "Something went wrong. Please try again.",
): Error {
  if (isMissingRelation(err)) return new Error(FEATURE_UNAVAILABLE_MSG);
  console.error("[money] db error:", err.code, err.message);
  return new Error(fallback);
}

export async function getAdminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export function untyped(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

/** Admin check: caller's own user_roles row (RLS lets users read their own). */
export async function assertAdmin(ctx: { supabase: unknown; userId: string }) {
  const db = untyped(ctx.supabase);
  const { data, error } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", ctx.userId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

export async function logAudit(
  admin: SupabaseClient,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {},
) {
  try {
    await admin.from("admin_audit_log").insert({
      actor_id: actorId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata,
    });
  } catch {
    // never fail the action because logging failed
  }
}

export function serverEnv(name: string): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

/** Bearer CRON_SECRET check (constant-time via hashing both sides). */
export async function isCronAuthorized(request: Request): Promise<boolean> {
  const secret = serverEnv("CRON_SECRET");
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const { timingSafeEqual, createHash } = await import("node:crypto");
  const a = createHash("sha256").update(header).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
