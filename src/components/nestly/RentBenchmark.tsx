import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getRentBenchmark, type RentBenchmarkResult } from "@/lib/benchmark.functions";
import { MIN_BENCHMARK_N, VERDICT_COPY, type PriceVerdict } from "@/lib/benchmark";
import { formatMoney, type ListingType, type PropertyType } from "@/lib/listings-data";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

const VERDICT_STYLE: Record<PriceVerdict, string> = {
  below: "bg-emerald-50 text-emerald-800 border-emerald-200",
  fair: "bg-muted text-ink border-border",
  above: "bg-amber-50 text-amber-900 border-amber-200",
};

function suffix(mode: ListingType) {
  return mode === "rent" ? "/mo" : "";
}

/** p25–p75 band with a median tick and an optional price marker. */
function RangeBar({
  p25,
  median,
  p75,
  price,
}: {
  p25: number;
  median: number;
  p75: number;
  price: number | null;
}) {
  // Pad the scale so the band sits in the middle and the price is visible.
  const lo = Math.min(p25, price ?? p25) * 0.85;
  const hi = Math.max(p75, price ?? p75) * 1.15;
  const pct = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo || 1)) * 100))}%`;
  return (
    <div className="relative mt-4 h-8" aria-hidden>
      <div className="absolute inset-x-0 top-3 h-2 rounded-full bg-ink/[0.06]" />
      <div
        className="absolute top-3 h-2 rounded-full bg-primary/30"
        style={{ left: pct(p25), width: `calc(${pct(p75)} - ${pct(p25)})` }}
      />
      <div className="absolute top-2 h-4 w-0.5 bg-primary" style={{ left: pct(median) }} />
      {price != null && (
        <div
          className="absolute top-0.5 h-7 w-0.5 -translate-x-1/2 rounded bg-ink"
          style={{ left: pct(price) }}
        />
      )}
    </div>
  );
}

function BenchmarkBody({
  r,
  showVerdict,
  title,
}: {
  r: Extract<RentBenchmarkResult, { insufficient: false }>;
  showVerdict: boolean;
  title: string;
}) {
  const what = r.mode === "rent" ? "rent" : "asking price";
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {showVerdict && r.verdict && (
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${VERDICT_STYLE[r.verdict]}`}
          >
            {VERDICT_COPY[r.verdict].label}
          </span>
        )}
      </div>
      <RangeBar p25={r.p25} median={r.median} p75={r.p75} price={showVerdict ? r.price : null} />
      <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-ink/50">Lower quarter</dt>
          <dd className="tabular text-sm font-semibold text-ink">{formatMoney(r.p25)}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-ink/50">Median</dt>
          <dd className="tabular text-sm font-semibold text-primary">{formatMoney(r.median)}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-ink/50">Upper quarter</dt>
          <dd className="tabular text-sm font-semibold text-ink">{formatMoney(r.p75)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-[12px] leading-snug text-ink/60">
        {showVerdict && r.verdict && r.price != null ? (
          <>
            This {what} of {formatMoney(r.price)}
            {suffix(r.mode)} is {VERDICT_COPY[r.verdict].detail}.{" "}
          </>
        ) : null}
        Based on {r.n} similar {r.segment.toLowerCase()} listings {r.scopeLabel} on Nestly. Asking
        prices only, not agreed rents.
      </p>
    </>
  );
}

/**
 * Listing detail: how this listing's price compares with similar published
 * listings nearby. The verdict uses the price stored in the DB.
 */
export function RentBenchmark({
  listingId,
  className = "",
}: {
  listingId: string;
  /** Accepted for API symmetry; the server reads the stored price. */
  price?: number;
  className?: string;
}) {
  const fetchBenchmark = useServerFn(getRentBenchmark);
  const q = useQuery({
    queryKey: ["rent-benchmark", listingId],
    queryFn: () => fetchBenchmark({ data: { listingId } }),
    staleTime: 10 * 60_000,
    retry: false,
  });

  const wrap = `rounded-2xl border border-border bg-card p-4 sm:p-5 ${className}`;
  if (q.isPending) {
    return (
      <div className={wrap} aria-busy="true">
        <div className="h-4 w-40 animate-pulse rounded bg-ink/[0.06]" />
        <div className="mt-4 h-2 w-full animate-pulse rounded-full bg-ink/[0.06]" />
        <div className="mt-4 h-3 w-3/4 animate-pulse rounded bg-ink/[0.06]" />
      </div>
    );
  }
  const r = q.data;
  if (q.isError || !r || "unavailable" in r) return null;
  if (r.insufficient) {
    return (
      <div className={wrap}>
        <h3 className="text-sm font-semibold text-ink">How this price compares</h3>
        <p className="mt-1.5 text-[12.5px] leading-snug text-ink/60">
          Not enough similar {r.segment.toLowerCase()} listings on Nestly yet to compare this price
          {r.n > 0 ? ` (we found ${r.n}; we need at least ${MIN_BENCHMARK_N})` : ""}.
        </p>
      </div>
    );
  }
  return (
    <section className={wrap} aria-label="Price comparison">
      <BenchmarkBody r={r} showVerdict title="How this price compares" />
    </section>
  );
}

/**
 * Owner listing form: typical asking prices for similar listings, with an
 * optional "use this price" action. Renders nothing until type + mode are set.
 */
export function PriceSuggestion({
  lat,
  lng,
  city,
  propertyType,
  beds,
  mode,
  price,
  onPick,
  className = "",
}: {
  lat?: number | null;
  lng?: number | null;
  city?: string | null;
  propertyType?: PropertyType | null;
  beds?: number | null;
  mode?: ListingType | null;
  /** Price currently typed by the owner, to show where it sits. */
  price?: number | null;
  onPick?: (price: number) => void;
  className?: string;
}) {
  const fetchBenchmark = useServerFn(getRentBenchmark);
  const input = useDebouncedValue(
    {
      lat: typeof lat === "number" ? Number(lat.toFixed(4)) : null,
      lng: typeof lng === "number" ? Number(lng.toFixed(4)) : null,
      city: city?.trim() || null,
      propertyType: propertyType ?? null,
      beds: Math.max(0, Math.floor(beds ?? 0)),
      mode: mode ?? null,
      price: price && price > 0 ? price : null,
    },
    500,
  );
  const ready = Boolean(input.propertyType && input.mode && (input.lat != null || input.city));
  const q = useQuery({
    queryKey: ["price-suggestion", input],
    queryFn: () =>
      fetchBenchmark({
        data: {
          lat: input.lat,
          lng: input.lng,
          city: input.city,
          propertyType: input.propertyType!,
          beds: input.beds,
          mode: input.mode!,
          price: input.price,
        },
      }),
    enabled: ready,
    staleTime: 10 * 60_000,
    retry: false,
  });

  if (!ready) return null;
  const wrap = `rounded-2xl border border-border bg-card p-4 ${className}`;
  if (q.isPending) {
    return (
      <div className={wrap} aria-busy="true">
        <div className="h-3.5 w-48 animate-pulse rounded bg-ink/[0.06]" />
        <div className="mt-3 h-2 w-full animate-pulse rounded-full bg-ink/[0.06]" />
      </div>
    );
  }
  const r = q.data;
  if (q.isError || !r || "unavailable" in r) return null;
  if (r.insufficient) {
    return (
      <div className={wrap}>
        <p className="text-[12.5px] leading-snug text-ink/60">
          Not enough similar listings on Nestly yet to suggest a price for this{" "}
          {r.segment.toLowerCase()}. Check a few comparable listings in your area before you decide.
        </p>
      </div>
    );
  }
  return (
    <div className={wrap} role="status">
      <BenchmarkBody
        r={r}
        showVerdict={r.price != null}
        title={r.mode === "rent" ? "Typical rent for similar places" : "Typical asking price"}
      />
      {onPick && (
        <div className="mt-3 flex flex-wrap gap-2">
          {[r.p25, r.median, r.p75].map((v, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onPick(v)}
              className="rounded-full border border-border bg-background px-3 py-1 text-xs font-semibold text-ink transition hover:border-ink/30"
            >
              Use {formatMoney(v)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
