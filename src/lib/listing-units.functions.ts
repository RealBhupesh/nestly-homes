import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  adminDb,
  assertListingOwner,
  isMissingRelation,
  UNAVAILABLE,
  type Unavailable,
} from "@/lib/supply-db";

// PG / bed-level inventory (public.listing_units).

export const SHARING_TYPES = ["single", "double", "triple", "quad"] as const;
export type SharingType = (typeof SHARING_TYPES)[number];
export const SHARING_LABEL: Record<SharingType, string> = {
  single: "Single",
  double: "Double sharing",
  triple: "Triple sharing",
  quad: "4-sharing",
};
export const SHARING_BEDS: Record<SharingType, number> = {
  single: 1,
  double: 2,
  triple: 3,
  quad: 4,
};

export interface ListingUnit {
  id: string;
  listing_id: string;
  label: string;
  sharing: SharingType;
  beds_total: number;
  beds_available: number;
  rent_per_bed: number;
  deposit: number | null;
  attached_bath: boolean;
  ac: boolean;
  notes: string | null;
  sort: number;
}

export interface UnitSummaryRow {
  sharing: SharingType;
  rooms: number;
  bedsTotal: number;
  bedsAvailable: number;
  fromRent: number;
}

export interface UnitAvailabilityData {
  units: ListingUnit[];
  summary: UnitSummaryRow[];
  bedsAvailable: number;
  bedsTotal: number;
  fromRent: number | null;
}

const COLUMNS =
  "id,listing_id,label,sharing,beds_total,beds_available,rent_per_bed,deposit,attached_bath,ac,notes,sort";

export function summarizeUnits(units: ListingUnit[]): UnitAvailabilityData {
  const by = new Map<SharingType, UnitSummaryRow>();
  for (const u of units) {
    const row = by.get(u.sharing) ?? {
      sharing: u.sharing,
      rooms: 0,
      bedsTotal: 0,
      bedsAvailable: 0,
      fromRent: Number.POSITIVE_INFINITY,
    };
    row.rooms += 1;
    row.bedsTotal += u.beds_total;
    row.bedsAvailable += u.beds_available;
    if (u.beds_available > 0) row.fromRent = Math.min(row.fromRent, u.rent_per_bed);
    by.set(u.sharing, row);
  }
  const summary = SHARING_TYPES.filter((s) => by.has(s)).map((s) => {
    const r = by.get(s)!;
    if (!Number.isFinite(r.fromRent)) {
      r.fromRent = Math.min(...units.filter((u) => u.sharing === s).map((u) => u.rent_per_bed));
    }
    return r;
  });
  const available = units.filter((u) => u.beds_available > 0);
  return {
    units,
    summary,
    bedsAvailable: units.reduce((n, u) => n + u.beds_available, 0),
    bedsTotal: units.reduce((n, u) => n + u.beds_total, 0),
    fromRent: available.length ? Math.min(...available.map((u) => u.rent_per_bed)) : null,
  };
}

/** Public: units of a PUBLISHED listing. */
export const getUnitAvailability = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data }): Promise<UnitAvailabilityData | Unavailable> => {
    const db = await adminDb();
    const { data: listing } = await db
      .from("listings")
      .select("id,status")
      .eq("id", data.listingId)
      .maybeSingle();
    if (!listing || (listing as { status: string }).status !== "published") {
      return summarizeUnits([]);
    }
    const { data: rows, error } = await db
      .from("listing_units")
      .select(COLUMNS)
      .eq("listing_id", data.listingId)
      .order("sort", { ascending: true });
    if (error) {
      if (isMissingRelation(error)) return UNAVAILABLE;
      console.error("[units] public read failed:", error.message);
      return summarizeUnits([]);
    }
    return summarizeUnits((rows ?? []) as ListingUnit[]);
  });

/** Owner: units of one of my listings (any status). */
export const getMyListingUnits = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ units: ListingUnit[] } | Unavailable> => {
    const db = await adminDb();
    await assertListingOwner(db, data.listingId, context.userId);
    const { data: rows, error } = await db
      .from("listing_units")
      .select(COLUMNS)
      .eq("listing_id", data.listingId)
      .order("sort", { ascending: true });
    if (error) {
      if (isMissingRelation(error)) return UNAVAILABLE;
      throw new Error("Could not load rooms.");
    }
    return { units: (rows ?? []) as ListingUnit[] };
  });

const unitInput = z
  .object({
    id: z.string().uuid().optional(),
    label: z.string().trim().min(1, "Give each room a name").max(60),
    sharing: z.enum(SHARING_TYPES),
    beds_total: z.coerce.number().int().min(1).max(12),
    beds_available: z.coerce.number().int().min(0).max(12),
    rent_per_bed: z.coerce.number().int().min(0).max(10_000_000),
    deposit: z.coerce.number().int().min(0).max(100_000_000).nullable(),
    attached_bath: z.boolean(),
    ac: z.boolean(),
    notes: z.string().trim().max(300).nullable(),
  })
  .refine((u) => u.beds_available <= u.beds_total, {
    message: "Available beds can't exceed total beds",
  });

/** Owner: replace the full set of units for a listing. */
export const saveListingUnits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ listingId: z.string().uuid(), units: z.array(unitInput).max(60) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ units: ListingUnit[] } | Unavailable> => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`units:save:${context.userId}`, 60, 3600);
    const db = await adminDb();
    await assertListingOwner(db, data.listingId, context.userId);

    const existing = await db.from("listing_units").select("id").eq("listing_id", data.listingId);
    if (existing.error) {
      if (isMissingRelation(existing.error)) return UNAVAILABLE;
      throw new Error("Could not save rooms.");
    }
    const existingIds = new Set(((existing.data ?? []) as { id: string }[]).map((r) => r.id));
    const keep = new Set(
      data.units.map((u) => u.id).filter((x): x is string => !!x && existingIds.has(x)),
    );
    const toDelete = [...existingIds].filter((id) => !keep.has(id));
    if (toDelete.length) {
      const del = await db
        .from("listing_units")
        .delete()
        .in("id", toDelete)
        .eq("listing_id", data.listingId);
      if (del.error) throw new Error("Could not save rooms.");
    }
    const rows = data.units.map((u, i) => ({
      ...(u.id && keep.has(u.id) ? { id: u.id } : {}),
      listing_id: data.listingId,
      label: u.label,
      sharing: u.sharing,
      beds_total: u.beds_total,
      beds_available: u.beds_available,
      rent_per_bed: u.rent_per_bed,
      deposit: u.deposit,
      attached_bath: u.attached_bath,
      ac: u.ac,
      notes: u.notes || null,
      sort: i,
    }));
    const updates = rows.filter((r) => "id" in r);
    const inserts = rows.filter((r) => !("id" in r));
    if (updates.length) {
      const up = await db.from("listing_units").upsert(updates, { onConflict: "id" });
      if (up.error) {
        console.error("[units] upsert failed:", up.error.message);
        throw new Error("Could not save rooms.");
      }
    }
    if (inserts.length) {
      const ins = await db.from("listing_units").insert(inserts);
      if (ins.error) {
        console.error("[units] insert failed:", ins.error.message);
        throw new Error("Could not save rooms.");
      }
    }
    const { data: fresh } = await db
      .from("listing_units")
      .select(COLUMNS)
      .eq("listing_id", data.listingId)
      .order("sort", { ascending: true });
    return { units: (fresh ?? []) as ListingUnit[] };
  });
