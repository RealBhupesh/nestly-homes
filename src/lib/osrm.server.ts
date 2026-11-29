// Optional road-routed travel times via an OSRM-compatible server.
//
// Configure with env OSRM_URL (e.g. "https://osrm.example.com"). Profiles
// default to the OSRM conventions "foot" / "bike" / "driving" (the HTTP API
// accepts any profile name; what matters is which profiles the server was
// built with). Override with OSRM_PROFILE_WALK / OSRM_PROFILE_BIKE /
// OSRM_PROFILE_DRIVE if your server uses different names.
//
// NOTE: the public demo server (router.project-osrm.org) only serves driving
// and forbids heavy use; run your own or use a hosted OSRM for production.
// Results are free-flow road times, not live traffic.

import type { CommuteMode } from "@/lib/commute";

export type RoutedMode = Extract<CommuteMode, "walk" | "bike" | "drive">;

function env(name: string): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function osrmBaseUrl(): string | null {
  const raw = env("OSRM_URL");
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return raw.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function isRoutedMode(m: string): m is RoutedMode {
  return m === "walk" || m === "bike" || m === "drive";
}

function profileFor(mode: RoutedMode): string {
  if (mode === "walk") return env("OSRM_PROFILE_WALK") ?? "foot";
  if (mode === "bike") return env("OSRM_PROFILE_BIKE") ?? "bike";
  return env("OSRM_PROFILE_DRIVE") ?? "driving";
}

interface Pt {
  lat: number;
  lng: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE = 5000;
const cache = new Map<string, { at: number; minutes: number | null }>();

const r5 = (n: number) => n.toFixed(5);
const keyOf = (mode: RoutedMode, from: Pt, to: Pt) =>
  `${mode}|${r5(from.lat)},${r5(from.lng)}|${r5(to.lat)},${r5(to.lng)}`;

function remember(k: string, minutes: number | null) {
  if (cache.size >= MAX_CACHE) {
    const now = Date.now();
    for (const [kk, v] of cache) if (now - v.at > TTL_MS) cache.delete(kk);
    if (cache.size >= MAX_CACHE) {
      const first = cache.keys().next().value;
      if (first !== undefined) cache.delete(first);
    }
  }
  cache.set(k, { at: Date.now(), minutes });
}

/**
 * Routed minutes from each origin to one destination, same order as `origins`.
 * `null` entries mean "no route found". Returns null overall when OSRM is not
 * configured or the request fails, so callers fall back to the approx estimate.
 */
export async function routedMinutesTo(
  dest: Pt,
  origins: Pt[],
  mode: RoutedMode,
): Promise<Array<number | null> | null> {
  const base = osrmBaseUrl();
  if (!base || origins.length === 0) return base ? [] : null;

  const out: Array<number | null | undefined> = origins.map((o) => {
    const c = cache.get(keyOf(mode, o, dest));
    return c && Date.now() - c.at < TTL_MS ? c.minutes : undefined;
  });
  const missing = origins.map((o, i) => ({ o, i })).filter(({ i }) => out[i] === undefined);

  // OSRM table requests are capped server-side (default max-table-size 100).
  for (let start = 0; start < missing.length; start += 50) {
    const chunk = missing.slice(start, start + 50);
    const coords = [dest, ...chunk.map((c) => c.o)]
      .map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`)
      .join(";");
    const sources = chunk.map((_, j) => j + 1).join(";");
    const url = `${base}/table/v1/${encodeURIComponent(profileFor(mode))}/${coords}?sources=${sources}&destinations=0&annotations=duration`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`OSRM ${res.status}`);
      const json = (await res.json()) as { code?: string; durations?: Array<Array<number | null>> };
      if (json.code !== "Ok" || !Array.isArray(json.durations))
        throw new Error("OSRM bad response");
      chunk.forEach((c, j) => {
        const sec = json.durations?.[j]?.[0];
        const minutes =
          typeof sec === "number" && Number.isFinite(sec) ? Math.round(sec / 60) : null;
        out[c.i] = minutes;
        remember(keyOf(mode, c.o, dest), minutes);
      });
    } catch (err) {
      console.warn("[osrm] table request failed:", (err as Error).message);
      return null;
    }
  }
  return out.map((m) => (m === undefined ? null : m));
}
