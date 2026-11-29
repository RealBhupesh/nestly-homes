// Commute-time helpers.
//
// Default: haversine distance × a detour factor ÷ a realistic average speed per
// mode. These are APPROXIMATE and must be labelled "approx." in the UI.
// Optional: when an OSRM-compatible routing server is configured (env
// OSRM_URL), src/lib/commute.functions.ts returns road-routed durations for
// walk / bike / drive. Neither source is real-time traffic or transit data.

import { CITIES, type MetroStation } from "@/lib/cities";

export type CommuteMode = "walk" | "bike" | "bus" | "drive";

export interface CommuteDest {
  key: string;
  label: string;
  hint: string;
  lat: number;
  lng: number;
}

// Curated Pune destinations. `custom` slot is reserved for a user pin.
export const COMMUTE_DESTS: CommuteDest[] = [
  { key: "coep", label: "COEP Tech University", hint: "Shivaji Nagar", lat: 18.5293, lng: 73.8566 },
  {
    key: "sym-viman",
    label: "Symbiosis Viman Nagar",
    hint: "Viman Nagar",
    lat: 18.5679,
    lng: 73.9143,
  },
  { key: "hinjewadi", label: "Hinjewadi IT Park", hint: "Phase 1", lat: 18.5913, lng: 73.7389 },
  {
    key: "pune-station",
    label: "Pune Railway Station",
    hint: "Central",
    lat: 18.5286,
    lng: 73.8743,
  },
  { key: "magarpatta", label: "Magarpatta City", hint: "Hadapsar", lat: 18.5158, lng: 73.928 },
];

// km/h — conservative urban averages including stops/lights.
const SPEED: Record<CommuteMode, number> = {
  walk: 4.8,
  bike: 16,
  bus: 18,
  drive: 24,
};

export const MODE_LABEL: Record<CommuteMode, string> = {
  walk: "Walk",
  bike: "Bike",
  bus: "Bus",
  drive: "Drive",
};

export const MODE_ICON: Record<CommuteMode, string> = {
  walk: "🚶",
  bike: "🚴",
  bus: "🚌",
  drive: "🚗",
};

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function commuteMinutes(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: CommuteMode,
): number {
  // Multiply haversine by a small detour factor to approximate street routing.
  const detour = mode === "walk" ? 1.25 : mode === "bike" ? 1.3 : 1.4;
  const km = haversineKm(from, to) * detour;
  return Math.round((km / SPEED[mode]) * 60);
}

export function getDest(key: string): CommuteDest | undefined {
  return COMMUTE_DESTS.find((d) => d.key === key);
}

export function isCommuteMode(v: string): v is CommuteMode {
  return v === "walk" || v === "bike" || v === "bus" || v === "drive";
}

/** Where a commute time came from. "approx" = straight-line estimate. */
export type CommuteSource = "approx" | "routed";

export const COMMUTE_SOURCE_LABEL: Record<CommuteSource, string> = {
  approx: "approx.",
  routed: "road-routed",
};

/** "~12 min (approx.)" style label. */
export function formatCommute(minutes: number, source: CommuteSource = "approx"): string {
  const m = Math.max(1, Math.round(minutes));
  const t =
    m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim() : `${m} min`;
  return source === "approx" ? `~${t} (approx.)` : t;
}

export interface NearestMetroResult {
  station: MetroStation;
  /** Straight-line distance, km. */
  distanceKm: number;
  /** Approximate walking time (street detour factor applied), minutes. */
  walkMinutes: number;
}

/**
 * Nearest metro stations to a point, nearest first. Uses the static station
 * list in src/lib/cities.ts. Returns [] when no station is within `maxKm`
 * (default 5 km — beyond that a metro station isn't a useful "nearby" fact).
 */
export function nearestMetro(
  lat: number,
  lng: number,
  opts: { limit?: number; maxKm?: number; citySlug?: string } = {},
): NearestMetroResult[] {
  const { limit = 1, maxKm = 5, citySlug } = opts;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  const here = { lat, lng };
  const stations = CITIES.filter((c) => !citySlug || c.slug === citySlug).flatMap((c) => c.metro);
  return stations
    .map((station) => {
      const distanceKm = haversineKm(here, station);
      return { station, distanceKm, walkMinutes: commuteMinutes(here, station, "walk") };
    })
    .filter((r) => r.distanceKm <= maxKm)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, Math.max(1, limit));
}
