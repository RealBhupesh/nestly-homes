// Shared helpers for the owner-supply features (units, referrals, verified
// photos, video tours, WhatsApp import). Their tables are created by
// supabase/migrations/20261128120200_owner_supply.sql and are NOT in the
// generated types yet, so they are accessed through an untyped client.
//
// Safe to import from client code: server-only modules are imported lazily.

import type { SupabaseClient } from "@supabase/supabase-js";

export const FEATURE_SOON = "This feature is being switched on — check back soon.";

export type Unavailable = { unavailable: true };
export const UNAVAILABLE: Unavailable = { unavailable: true };

export function isUnavailable(v: unknown): v is Unavailable {
  return Boolean(v && typeof v === "object" && (v as { unavailable?: unknown }).unavailable);
}

/** True when a PostgREST/Postgres error means the table/function isn't there yet. */
export function isMissingRelation(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = err.message ?? "";
  return (
    code === "42P01" ||
    code === "42883" ||
    code === "PGRST205" ||
    code === "PGRST202" ||
    /does not exist/i.test(msg) ||
    /Could not find the (table|function)/i.test(msg) ||
    /schema cache/i.test(msg)
  );
}

/** Service-role client, untyped. Server only. */
export async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/** Cast the user-scoped client from requireSupabaseAuth to an untyped client. */
export function untyped(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

/** Throws unless `userId` owns `listingId`. Returns basic listing fields. */
export async function assertListingOwner(
  db: SupabaseClient,
  listingId: string,
  userId: string,
): Promise<{
  id: string;
  owner_id: string;
  status: string;
  latitude: number | null;
  longitude: number | null;
}> {
  const { data, error } = await db
    .from("listings")
    .select("id, owner_id, status, latitude, longitude")
    .eq("id", listingId)
    .maybeSingle();
  if (error) throw new Error("Could not load that listing.");
  if (!data || (data as { owner_id: string }).owner_id !== userId) {
    throw new Error("You can only change your own listings.");
  }
  return data as {
    id: string;
    owner_id: string;
    status: string;
    latitude: number | null;
    longitude: number | null;
  };
}
