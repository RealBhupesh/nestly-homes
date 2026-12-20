// Server-only helpers for area pages and rent benchmarks. Reads a light
// projection of PUBLISHED listings (no contact details, no descriptions) for a
// whole city and caches it briefly in memory per server instance.
//
// Import dynamically from server-fn handlers:
//   const { loadCityRows } = await import("@/lib/areas.server");

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { fetchAllRows } from "@/lib/db-paging";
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
/** Hard cap per query (safety valve; logged when hit). */
const MAX_ROWS = 20_000;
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

  // Page through results: a single .limit(n) is silently capped at max-rows.
  async function pageAll(
    build: Parameters<typeof fetchAllRows<RawRow>>[0],
    label: string,
  ): Promise<RawRow[]> {
    const r = await fetchAllRows<RawRow>(build, {
      max: MAX_ROWS,
      label: `areas ${city.slug} ${label}`,
    });
    if (r.error) throw new Error(r.error.message);
    return r.data;
  }

  const [geoRows, textRows] = await Promise.all([
    pageAll(
      (from, to) =>
        supabaseAdmin
          .from("listings")
          .select(LIGHT_COLUMNS)
          .eq("status", "published")
          .gte("latitude", south)
          .lte("latitude", north)
          .gte("longitude", west)
          .lte("longitude", east)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      "geo",
    ),
    pageAll(
      (from, to) =>
        supabaseAdmin
          .from("listings")
          .select(LIGHT_COLUMNS)
          .eq("status", "published")
          .is("latitude", null)
          .or(aliasFilter)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      "text",
    ),
  ]);

  const byId = new Map<string, LightRow>();
  for (const r of [...geoRows, ...textRows]) {
    byId.set(r.id, toLight(r));
  }
  const rows = [...byId.values()];
  cache.set(city.slug, { at: Date.now(), rows });
  return rows;
}
