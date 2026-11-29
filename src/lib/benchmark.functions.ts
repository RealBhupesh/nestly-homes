import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PROPERTY_TYPES, isUuid, type ListingType, type PropertyType } from "@/lib/listings-data";
import {
  MIN_BENCHMARK_N,
  bedsMatter,
  priceVerdict,
  segmentLabel,
  summarizePrices,
  type PriceVerdict,
} from "@/lib/benchmark";

// Rent / price benchmarking against comparable PUBLISHED listings on Nestly.
// Comparable = same mode (rent/sale), same property type and, for flats and
// houses, the same bedroom count. Scope widens from ~2.5 km → same
// neighbourhood → whole city until there are at least MIN_BENCHMARK_N.
// We never show percentiles or a verdict below that threshold.

export const BENCHMARK_RADIUS_KM = 2.5;

const byListing = z.object({
  listingId: z.string().max(100),
});

const byAttributes = z.object({
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  propertyType: z.enum(PROPERTY_TYPES as [PropertyType, ...PropertyType[]]),
  beds: z.number().int().min(0).max(20),
  mode: z.enum(["rent", "sale"]),
  /** Optional price to judge (owner form). */
  price: z.number().min(0).max(1e11).nullable().optional(),
});

const inputSchema = z.union([byListing, byAttributes]);
export type RentBenchmarkInput = z.input<typeof inputSchema>;

export type BenchmarkScope = "nearby" | "area" | "city";

export type RentBenchmarkResult =
  | { unavailable: true }
  | { insufficient: true; n: number; segment: string; mode: ListingType }
  | {
      insufficient: false;
      n: number;
      p25: number;
      median: number;
      p75: number;
      mode: ListingType;
      segment: string;
      scope: BenchmarkScope;
      /** "within 2.5 km", "in Kothrud", "in Pune". */
      scopeLabel: string;
      price: number | null;
      verdict: PriceVerdict | null;
    };

export const getRentBenchmark = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => inputSchema.parse(input))
  .handler(async ({ data }): Promise<RentBenchmarkResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadCityRows } = await import("@/lib/areas.server");
    const { assignNeighbourhood, cityFor } = await import("@/lib/cities");
    const { haversineKm } = await import("@/lib/commute");
    const { rateLimit, clientIp } = await import("@/lib/rate-limit");

    try {
      const { getRequest } = await import("@tanstack/react-start/server");
      const rl = await rateLimit(`bench:${clientIp(getRequest())}`, 120, 600);
      if (!rl.ok) return { unavailable: true };
    } catch {
      /* no request context; skip */
    }

    // 1. Resolve the target listing / attributes. Prices for an existing
    // listing are read from the DB, never trusted from the client.
    let target: {
      id: string | null;
      mode: ListingType;
      type: PropertyType;
      beds: number;
      lat: number | null;
      lng: number | null;
      city: string | null;
      address: string | null;
      price: number | null;
    };
    if ("listingId" in data) {
      if (!isUuid(data.listingId)) return { unavailable: true };
      const { data: row, error } = await supabaseAdmin
        .from("listings")
        .select("id,mode,property_type,bedrooms,price_amount,latitude,longitude,city,address_line")
        .eq("id", data.listingId)
        .eq("status", "published")
        .maybeSingle();
      if (error || !row) return { unavailable: true };
      const hasCoords = typeof row.latitude === "number" && typeof row.longitude === "number";
      target = {
        id: row.id,
        mode: row.mode,
        type: row.property_type,
        beds: row.bedrooms ?? 0,
        lat: hasCoords ? row.latitude : null,
        lng: hasCoords ? row.longitude : null,
        city: row.city,
        address: row.address_line,
        price: Number(row.price_amount) || null,
      };
    } else {
      const hasCoords = typeof data.lat === "number" && typeof data.lng === "number";
      target = {
        id: null,
        mode: data.mode,
        type: data.propertyType,
        beds: data.beds,
        lat: hasCoords ? data.lat! : null,
        lng: hasCoords ? data.lng! : null,
        city: data.city ?? null,
        address: null,
        price: data.price && data.price > 0 ? data.price : null,
      };
    }

    const segment = segmentLabel(target.type, target.beds);
    const city = cityFor({ lat: target.lat, lng: target.lng, city: target.city });
    if (!city) return { insufficient: true, n: 0, segment, mode: target.mode };

    let rows;
    try {
      rows = await loadCityRows(city);
    } catch {
      return { unavailable: true };
    }

    const clampBeds = (b: number) => Math.max(1, Math.min(5, b));
    const comps = rows.filter(
      (r) =>
        r.id !== target.id &&
        r.mode === target.mode &&
        r.type === target.type &&
        r.price > 0 &&
        (!bedsMatter(target.type) || clampBeds(r.beds) === clampBeds(target.beds)),
    );

    const stages: Array<{ scope: BenchmarkScope; label: string; prices: number[] }> = [];
    if (target.lat != null && target.lng != null) {
      const here = { lat: target.lat, lng: target.lng };
      stages.push({
        scope: "nearby",
        label: `within ${BENCHMARK_RADIUS_KM} km`,
        prices: comps
          .filter(
            (r) =>
              r.lat != null &&
              r.lng != null &&
              haversineKm(here, { lat: r.lat, lng: r.lng }) <= BENCHMARK_RADIUS_KM,
          )
          .map((r) => r.price),
      });
    }
    const area = assignNeighbourhood(city, {
      lat: target.lat,
      lng: target.lng,
      address: target.address,
    });
    if (area) {
      stages.push({
        scope: "area",
        label: `in ${area.name}`,
        prices: comps
          .filter((r) => assignNeighbourhood(city, r)?.slug === area.slug)
          .map((r) => r.price),
      });
    }
    stages.push({ scope: "city", label: `in ${city.name}`, prices: comps.map((r) => r.price) });

    const pick = stages.find((s) => s.prices.length >= MIN_BENCHMARK_N);
    if (!pick) {
      return {
        insufficient: true,
        n: Math.max(...stages.map((s) => s.prices.length)),
        segment,
        mode: target.mode,
      };
    }
    const s = summarizePrices(pick.prices)!;
    return {
      insufficient: false,
      n: s.n,
      p25: s.p25,
      median: s.median,
      p75: s.p75,
      mode: target.mode,
      segment,
      scope: pick.scope,
      scopeLabel: pick.label,
      price: target.price,
      verdict: target.price != null ? priceVerdict(target.price, s) : null,
    };
  });
