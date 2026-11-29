import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Listing, ListingType } from "@/lib/listings-data";
import type { Segment } from "@/lib/benchmark";
import type { CommuteSource, CommuteMode } from "@/lib/commute";
import { getListingsByIds } from "@/lib/public-listings.functions";

// Public data for neighbourhood guides (/neighborhoods, /neighborhoods/$slug)
// and "near" landing pages (/near/$slug). All numbers are computed from live
// PUBLISHED listings; when there are none we return zeros, never estimates.

async function hydrateIds(ids: string[]): Promise<Listing[]> {
  // getListingsByIds selects public-safe columns only and caps at 12 per call.
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 12) chunks.push(ids.slice(i, i + 12));
  const parts = await Promise.all(chunks.map((c) => getListingsByIds({ data: { ids: c } })));
  const byId = new Map(parts.flat().map((l) => [l.id, l]));
  return ids.map((id) => byId.get(id)).filter((l): l is Listing => Boolean(l));
}

function range(prices: number[]): { min: number; max: number } | null {
  const xs = prices.filter((p) => p > 0);
  if (xs.length === 0) return null;
  return { min: Math.min(...xs), max: Math.max(...xs) };
}

// ---------------------------------------------------------------------------
// Index: listing counts per neighbourhood for launched cities
// ---------------------------------------------------------------------------

export interface AreaIndexResult {
  failed: boolean;
  cities: Array<{ slug: string; total: number; counts: Record<string, number> }>;
}

export const getAreaIndex = createServerFn({ method: "GET" }).handler(
  async (): Promise<AreaIndexResult> => {
    const { launchedCities, assignNeighbourhood } = await import("@/lib/cities");
    const { loadCityRows } = await import("@/lib/areas.server");
    const out: AreaIndexResult = { failed: false, cities: [] };
    for (const city of launchedCities()) {
      try {
        const rows = await loadCityRows(city);
        const counts: Record<string, number> = {};
        for (const r of rows) {
          const a = assignNeighbourhood(city, r);
          if (a) counts[a.slug] = (counts[a.slug] ?? 0) + 1;
        }
        out.cities.push({ slug: city.slug, total: rows.length, counts });
      } catch {
        out.failed = true;
        out.cities.push({ slug: city.slug, total: 0, counts: {} });
      }
    }
    return out;
  },
);

// ---------------------------------------------------------------------------
// Neighbourhood page
// ---------------------------------------------------------------------------

export interface NeighbourhoodPageData {
  failed: boolean;
  total: number;
  rentCount: number;
  saleCount: number;
  segments: Segment[];
  rentRange: { min: number; max: number } | null;
  saleRange: { min: number; max: number } | null;
  listings: Listing[];
  nearbyCounts: Record<string, number>;
}

export const getNeighbourhoodPage = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ slug: z.string().max(80) }).parse(input))
  .handler(async ({ data }): Promise<NeighbourhoodPageData | null> => {
    const { getNeighbourhood, assignNeighbourhood } = await import("@/lib/cities");
    const { segmentPrices } = await import("@/lib/benchmark");
    const found = getNeighbourhood(data.slug);
    if (!found || !found.city.launched) return null;
    const { city, area } = found;
    const empty: NeighbourhoodPageData = {
      failed: true,
      total: 0,
      rentCount: 0,
      saleCount: 0,
      segments: [],
      rentRange: null,
      saleRange: null,
      listings: [],
      nearbyCounts: {},
    };
    try {
      const { loadCityRows } = await import("@/lib/areas.server");
      const rows = await loadCityRows(city);
      const nearbyCounts: Record<string, number> = {};
      const mine = rows.filter((r) => {
        const a = assignNeighbourhood(city, r);
        if (a) nearbyCounts[a.slug] = (nearbyCounts[a.slug] ?? 0) + 1;
        return a?.slug === area.slug;
      });
      const rent = mine.filter((r) => r.mode === "rent");
      const sale = mine.filter((r) => r.mode === "sale");
      const top = [...mine]
        .sort(
          (a, b) =>
            Number(b.isFeatured) - Number(a.isFeatured) || b.createdAt.localeCompare(a.createdAt),
        )
        .slice(0, 9)
        .map((r) => r.id);
      return {
        failed: false,
        total: mine.length,
        rentCount: rent.length,
        saleCount: sale.length,
        segments: segmentPrices(mine),
        rentRange: range(rent.map((r) => r.price)),
        saleRange: range(sale.map((r) => r.price)),
        listings: await hydrateIds(top),
        nearbyCounts,
      };
    } catch (err) {
      console.error("[areas] neighbourhood page failed:", (err as Error).message);
      return empty;
    }
  });

// ---------------------------------------------------------------------------
// Near page: listings within N km of a destination, nearest first
// ---------------------------------------------------------------------------

export interface NearListing {
  listing: Listing;
  distanceKm: number;
  /** Road-routed minutes per mode when OSRM is configured; absent otherwise. */
  routed: Partial<Record<CommuteMode, number>>;
}

export interface NearPageData {
  failed: boolean;
  radiusKm: number;
  total: number;
  rentCount: number;
  segments: Segment[];
  items: NearListing[];
  routedModes: CommuteMode[];
  source: CommuteSource;
}

export const NEAR_RADII = [1, 2, 3, 5, 8] as const;

export const getNearPage = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) =>
    z
      .object({
        slug: z.string().max(80),
        km: z.number().min(0.5).max(10).optional(),
        mode: z.enum(["rent", "sale"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<NearPageData | null> => {
    const { getNearDestination } = await import("@/lib/cities");
    const { haversineKm } = await import("@/lib/commute");
    const { segmentPrices } = await import("@/lib/benchmark");
    const found = getNearDestination(data.slug);
    if (!found || !found.city.launched) return null;
    const { city, dest } = found;
    const radiusKm = data.km ?? dest.radiusKm;
    const base: NearPageData = {
      failed: false,
      radiusKm,
      total: 0,
      rentCount: 0,
      segments: [],
      items: [],
      routedModes: [],
      source: "approx",
    };
    try {
      const { loadCityRows } = await import("@/lib/areas.server");
      const rows = await loadCityRows(city);
      const within = rows
        .filter((r) => r.lat != null && r.lng != null && (!data.mode || r.mode === data.mode))
        .map((r) => ({ r, d: haversineKm(dest, { lat: r.lat!, lng: r.lng! }) }))
        .filter((x) => x.d <= radiusKm)
        .sort((a, b) => a.d - b.d);
      const top = within.slice(0, 24);
      const listings = await hydrateIds(top.map((x) => x.r.id));
      const dist = new Map(top.map((x) => [x.r.id, x.d]));

      // Optional road-routed times (cached server-side for 24h).
      const routedModes: CommuteMode[] = [];
      const routedBy = new Map<string, Partial<Record<CommuteMode, number>>>();
      const { osrmBaseUrl, routedMinutesTo } = await import("@/lib/osrm.server");
      const geo = listings.filter((l) => l.lat != null && l.lng != null);
      if (osrmBaseUrl() && geo.length > 0) {
        const modes = ["walk", "bike", "drive"] as const;
        const results = await Promise.all(
          modes.map((m) =>
            routedMinutesTo(
              dest,
              geo.map((l) => ({ lat: l.lat!, lng: l.lng! })),
              m,
            ),
          ),
        );
        results.forEach((mins, mi) => {
          if (!mins) return;
          routedModes.push(modes[mi]);
          geo.forEach((l, i) => {
            const v = mins[i];
            if (typeof v === "number") {
              const cur = routedBy.get(l.id) ?? {};
              cur[modes[mi]] = v;
              routedBy.set(l.id, cur);
            }
          });
        });
      }

      const rentRows = within.filter((x) => x.r.mode === ("rent" as ListingType));
      return {
        ...base,
        total: within.length,
        rentCount: rentRows.length,
        segments: segmentPrices(within.map((x) => x.r)),
        items: listings.map((l) => ({
          listing: l,
          distanceKm: dist.get(l.id) ?? 0,
          routed: routedBy.get(l.id) ?? {},
        })),
        routedModes,
        source: routedModes.length > 0 ? "routed" : "approx",
      };
    } catch (err) {
      console.error("[areas] near page failed:", (err as Error).message);
      return { ...base, failed: true };
    }
  });
