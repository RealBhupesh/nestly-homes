// Server-only helpers for area pages and rent benchmarks. Reads a light
// projection of PUBLISHED listings (no contact details, no descriptions) for a
// whole city and caches it briefly in memory per server instance.
//
// Import dynamically from server-fn handlers:
//   const { loadCityRows } = await import("@/lib/areas.server");

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { City } from "@/lib/cities";
import type { ListingType, PropertyType } from "@/lib/listings-data";

export interface LightRow {
  id: string;
  mode: ListingType;
  type: PropertyType;
  beds: number;
  price: number;
  lat: number | null;
  lng: number | null;
  address: string | null;
  city: string;
  createdAt: string;
  isFeatured: boolean;
}

const LIGHT_COLUMNS =
  "id,mode,property_type,bedrooms,price_amount,latitude,longitude,address_line,city,created_at,is_featured";
const MAX_ROWS = 4000;
const TTL_MS = 5 * 60 * 1000;

interface RawRow {
  id: string;
  mode: ListingType;
  property_type: PropertyType;
  bedrooms: number | null;
  price_amount: number | string;
  latitude: number | null;
  longitude: number | null;
  address_line: string | null;
  city: string;
  created_at: string;
  is_featured: boolean;
}

function toLight(r: RawRow): LightRow {
  const hasCoords = typeof r.latitude === "number" && typeof r.longitude === "number";
  return {
    id: r.id,
    mode: r.mode,
    type: r.property_type,
    beds: r.bedrooms ?? 0,
    price: Number(r.price_amount) || 0,
    lat: hasCoords ? r.latitude : null,
    lng: hasCoords ? r.longitude : null,
    address: r.address_line,
    city: r.city,
    createdAt: r.created_at,
    isFeatured: Boolean(r.is_featured),
  };
}

const cache = new Map<string, { at: number; rows: LightRow[] }>();

/** Escape a value for use inside a PostgREST `or=(...)` ilike filter. */
function orSafe(v: string): string {
  return v.replace(/[,()*%\\]/g, " ").trim();
}

/**
 * All published listings in a city: rows whose coordinates fall inside the
 * city bbox, plus rows without coordinates whose `city` text matches an alias.
 * Throws on DB error (callers decide how to degrade).
 */
export async function loadCityRows(city: City): Promise<LightRow[]> {
  const hit = cache.get(city.slug);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;

  const { south, west, north, east } = city.bbox;
  const aliasFilter = city.cityAliases.map((a) => `city.ilike.%${orSafe(a)}%`).join(",");

  const [geoRes, textRes] = await Promise.all([
    supabaseAdmin
      .from("listings")
      .select(LIGHT_COLUMNS)
      .eq("status", "published")
      .gte("latitude", south)
      .lte("latitude", north)
      .gte("longitude", west)
      .lte("longitude", east)
      .order("created_at", { ascending: false })
      .limit(MAX_ROWS),
    supabaseAdmin
      .from("listings")
      .select(LIGHT_COLUMNS)
      .eq("status", "published")
      .is("latitude", null)
      .or(aliasFilter)
      .order("created_at", { ascending: false })
      .limit(MAX_ROWS),
  ]);
  if (geoRes.error) throw new Error(geoRes.error.message);
  if (textRes.error) throw new Error(textRes.error.message);

  const byId = new Map<string, LightRow>();
  for (const r of [...(geoRes.data ?? []), ...(textRes.data ?? [])] as unknown as RawRow[]) {
    byId.set(r.id, toLight(r));
  }
  const rows = [...byId.values()];
  cache.set(city.slug, { at: Date.now(), rows });
  return rows;
}
