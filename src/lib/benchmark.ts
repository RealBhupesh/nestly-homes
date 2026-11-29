// Pure rent/price statistics helpers shared by the benchmark server fn,
// neighbourhood pages and tests. No I/O here.

import { PROPERTY_TYPE_LABEL, type ListingType, type PropertyType } from "@/lib/listings-data";

/** Minimum comparable listings before we show a verdict or a typical price. */
export const MIN_BENCHMARK_N = 5;

/**
 * Percentile with linear interpolation between closest ranks (the same
 * definition as numpy's default / Excel PERCENTILE.INC). `p` is 0–100.
 * Returns NaN for an empty input.
 */
export function percentile(values: number[], p: number): number {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return Number.NaN;
  if (xs.length === 1) return xs[0];
  const clamped = Math.min(100, Math.max(0, p));
  const rank = (clamped / 100) * (xs.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return xs[lo] + (xs[hi] - xs[lo]) * (rank - lo);
}

export interface PriceSummary {
  n: number;
  min: number;
  max: number;
  mean: number;
  p25: number;
  median: number;
  p75: number;
}

/** Summary stats; null when there are no valid prices. Values rounded to whole rupees. */
export function summarizePrices(values: number[]): PriceSummary | null {
  const xs = values.filter((v) => Number.isFinite(v) && v > 0);
  if (xs.length === 0) return null;
  const sum = xs.reduce((a, b) => a + b, 0);
  return {
    n: xs.length,
    min: Math.round(Math.min(...xs)),
    max: Math.round(Math.max(...xs)),
    mean: Math.round(sum / xs.length),
    p25: Math.round(percentile(xs, 25)),
    median: Math.round(percentile(xs, 50)),
    p75: Math.round(percentile(xs, 75)),
  };
}

export type PriceVerdict = "below" | "fair" | "above";

/** below = under the 25th percentile, above = over the 75th, otherwise fair. */
export function priceVerdict(price: number, s: Pick<PriceSummary, "p25" | "p75">): PriceVerdict {
  if (price < s.p25) return "below";
  if (price > s.p75) return "above";
  return "fair";
}

export const VERDICT_COPY: Record<PriceVerdict, { label: string; detail: string }> = {
  below: { label: "Below typical", detail: "lower than most similar listings" },
  fair: { label: "Typical", detail: "within the middle half of similar listings" },
  above: { label: "Above typical", detail: "higher than most similar listings" },
};

/** Types where bedroom count matters for comparisons. */
export function bedsMatter(t: PropertyType): boolean {
  return t === "apartment" || t === "house";
}

/** Stable grouping key for "rent by BHK/type" tables. */
export function segmentKey(mode: ListingType, type: PropertyType, beds: number): string {
  return bedsMatter(type) ? `${mode}:${type}:${Math.max(1, Math.min(5, beds))}` : `${mode}:${type}`;
}

/** Human label for a segment, e.g. "2 BHK apartment", "PG", "Room". */
export function segmentLabel(type: PropertyType, beds: number): string {
  if (!bedsMatter(type)) return PROPERTY_TYPE_LABEL[type];
  const b = Math.max(1, Math.min(5, beds));
  return `${b}${b === 5 ? "+" : ""} BHK ${PROPERTY_TYPE_LABEL[type].toLowerCase()}`;
}

export interface Segment {
  key: string;
  mode: ListingType;
  label: string;
  summary: PriceSummary;
}

/** Group rows into segments and summarise each. Sorted by mode, then most listings. */
export function segmentPrices(
  rows: Array<{ mode: ListingType; type: PropertyType; beds: number; price: number }>,
): Segment[] {
  const groups = new Map<string, { mode: ListingType; label: string; prices: number[] }>();
  for (const r of rows) {
    const key = segmentKey(r.mode, r.type, r.beds);
    const g = groups.get(key) ?? { mode: r.mode, label: segmentLabel(r.type, r.beds), prices: [] };
    g.prices.push(r.price);
    groups.set(key, g);
  }
  const out: Segment[] = [];
  for (const [key, g] of groups) {
    const summary = summarizePrices(g.prices);
    if (summary) out.push({ key, mode: g.mode, label: g.label, summary });
  }
  return out.sort(
    (a, b) =>
      (a.mode === b.mode ? 0 : a.mode === "rent" ? -1 : 1) ||
      b.summary.n - a.summary.n ||
      a.label.localeCompare(b.label),
  );
}
