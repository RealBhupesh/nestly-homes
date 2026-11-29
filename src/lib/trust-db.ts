// Small helpers shared by the trust & safety server functions.
import type { SupabaseClient } from "@supabase/supabase-js";

export type PgErr = { message?: string; code?: string; details?: string } | null | undefined;

export const FEATURE_UNAVAILABLE = "This feature is being switched on — check back soon.";

/** True when the table/relation doesn't exist yet (migration not applied). */
export function isMissingRelation(err: PgErr): boolean {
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

/** True when a column doesn't exist yet (e.g. listing_reviews before the migration). */
export function isMissingColumn(err: PgErr): boolean {
  if (!err) return false;
  const msg = err.message ?? "";
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist/i.test(msg) ||
    /Could not find the .* column/i.test(msg)
  );
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getAdminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export function asDb(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

/** Admin check via the caller's own user_roles rows (same as admin.functions.ts). */
export async function assertAdmin(ctx: { supabase: unknown; userId: string }) {
  const { data, error } = await asDb(ctx.supabase)
    .from("user_roles")
    .select("role")
    .eq("user_id", ctx.userId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

export async function logAudit(
  actorId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {},
) {
  try {
    const db = await getAdminDb();
    await db.from("admin_audit_log").insert({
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
