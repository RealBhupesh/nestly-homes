import { lazy, Suspense, useState, type ReactNode } from "react";
import { ClientOnly, Link } from "@tanstack/react-router";
import { Logo } from "./Logo";
import { formatMoney, type Listing } from "@/lib/listings-data";
import { MIN_BENCHMARK_N, type Segment } from "@/lib/benchmark";

// Shared building blocks for /neighborhoods and /near pages.

const ListingsMap = lazy(() =>
  import("@/components/nestly/ListingsMap").then((m) => ({ default: m.ListingsMap })),
);

export function AreaShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-svh bg-background text-ink">
      <header className="border-b border-ink/10">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Logo />
          <nav className="flex items-center gap-2" aria-label="Area guides">
            <Link
              to="/neighborhoods"
              className="hidden rounded-full px-3 py-1.5 text-[13px] font-medium text-ink/70 transition hover:text-ink sm:inline-flex"
            >
              Neighbourhoods
            </Link>
            <Link
              to="/search"
              search={{ mode: "rent" }}
              className="rounded-full border border-ink/10 px-3.5 py-1.5 text-[13px] font-medium text-ink/80 transition hover:border-ink/25 hover:text-ink"
            >
              Browse homes
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6 sm:pt-12">{children}</main>
    </div>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-primary">{children}</p>
  );
}

export function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-ink/50">
        {label}
      </div>
      <div className="tabular mt-1 text-xl font-semibold text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-[11.5px] text-ink/50">{hint}</div>}
    </div>
  );
}

/** Asking prices by segment. Median/average only shown with enough listings. */
export function SegmentTable({ segments, caption }: { segments: Segment[]; caption: string }) {
  if (segments.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full min-w-[520px] text-left text-[13px]">
        <caption className="px-4 pt-3 text-left text-[11.5px] text-ink/55">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-[10.5px] uppercase tracking-wider text-ink/50">
            <th scope="col" className="px-4 py-2 font-semibold">
              Type
            </th>
            <th scope="col" className="px-4 py-2 font-semibold">
              Listings
            </th>
            <th scope="col" className="px-4 py-2 font-semibold">
              Median
            </th>
            <th scope="col" className="px-4 py-2 font-semibold">
              Average
            </th>
            <th scope="col" className="px-4 py-2 font-semibold">
              Range
            </th>
          </tr>
        </thead>
        <tbody>
          {segments.map((s) => {
            const enough = s.summary.n >= MIN_BENCHMARK_N;
            const unit = s.mode === "rent" ? "/mo" : "";
            return (
              <tr key={s.key} className="border-b border-border/60 last:border-0">
                <th scope="row" className="px-4 py-2.5 font-medium text-ink">
                  {s.label}
                  <span className="ml-1.5 text-[11px] font-normal text-ink/45">
                    {s.mode === "rent" ? "rent" : "sale"}
                  </span>
                </th>
                <td className="tabular px-4 py-2.5">{s.summary.n}</td>
                <td className="tabular px-4 py-2.5 font-semibold">
                  {enough ? `${formatMoney(s.summary.median)}${unit}` : "—"}
                </td>
                <td className="tabular px-4 py-2.5">
                  {enough ? `${formatMoney(s.summary.mean)}${unit}` : "—"}
                </td>
                <td className="tabular px-4 py-2.5 text-ink/70">
                  {s.summary.n === 1
                    ? formatMoney(s.summary.min)
                    : `${formatMoney(s.summary.min)} – ${formatMoney(s.summary.max)}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="px-4 pb-3 pt-1 text-[11px] text-ink/45">
        Median and average appear once a type has at least {MIN_BENCHMARK_N} listings. Asking prices
        from live listings on Nestly, not agreed rents.
      </p>
    </div>
  );
}

export function AreaMap({
  listings,
  centre,
  radiusKm,
  label,
}: {
  listings: Listing[];
  centre: { lat: number; lng: number };
  radiusKm: number;
  label: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const zoom = radiusKm >= 4 ? 12.3 : radiusKm >= 2.5 ? 13 : 13.6;
  return (
    <div className="relative h-[320px] overflow-hidden rounded-3xl border border-border bg-muted sm:h-[380px]">
      <ClientOnly fallback={<div className="h-full w-full animate-pulse bg-ink/[0.04]" />}>
        <Suspense fallback={<div className="h-full w-full animate-pulse bg-ink/[0.04]" />}>
          <ListingsMap
            listings={listings}
            hoveredId={hovered}
            onHover={setHovered}
            flyTo={{ lat: centre.lat, lng: centre.lng, zoom, label }}
            radiusKm={radiusKm}
          />
        </Suspense>
      </ClientOnly>
    </div>
  );
}

export function ListYourPlaceCta({ areaName }: { areaName: string }) {
  return (
    <section className="rounded-3xl bg-ink p-6 text-cream sm:p-8">
      <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
        List your place in {areaName}
      </h2>
      <p className="mt-2 max-w-xl text-[14px] text-cream/75">
        Posting on Nestly is free and there's no brokerage. Renters message you directly.
      </p>
      <Link
        to="/dashboard/new"
        className="mt-5 inline-flex rounded-full bg-cream px-5 py-2.5 text-sm font-semibold text-ink transition hover:-translate-y-0.5"
      >
        List a place
      </Link>
    </section>
  );
}

/** Serialise JSON-LD safely for a <script> tag. */
export function jsonLdScript(data: unknown) {
  return {
    type: "application/ld+json",
    children: JSON.stringify(data).replace(/</g, "\\u003c"),
  };
}
