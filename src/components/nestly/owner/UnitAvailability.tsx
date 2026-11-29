import { useQuery } from "@tanstack/react-query";
import { BedDouble, Bath, Snowflake } from "lucide-react";
import {
  getUnitAvailability,
  SHARING_LABEL,
  type UnitAvailabilityData,
} from "@/lib/listing-units.functions";
import { isUnavailable } from "@/lib/supply-db";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/**
 * Public bed availability for PG / room listings: beds free per sharing type
 * and "from ₹X/bed". Renders nothing when the listing has no units (or the
 * feature isn't switched on yet), so it is safe to mount on every listing.
 */
export function UnitAvailability({ listingId }: { listingId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["unit-availability", listingId],
    queryFn: () => getUnitAvailability({ data: { listingId } }),
    staleTime: 60_000,
  });

  if (isLoading) {
    return (
      <div className="h-28 animate-pulse rounded-2xl border border-border/60 bg-card" aria-hidden />
    );
  }
  if (isError || !data || isUnavailable(data)) return null;
  const d = data as UnitAvailabilityData;
  if (d.units.length === 0) return null;

  return (
    <section
      aria-labelledby="unit-availability-h"
      className="rounded-2xl border border-border/60 bg-card p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-ink/50">
            Rooms & beds
          </p>
          <h2 id="unit-availability-h" className="mt-1 text-lg font-medium text-ink">
            {d.bedsAvailable > 0
              ? `${d.bedsAvailable} bed${d.bedsAvailable === 1 ? "" : "s"} available`
              : "Currently full"}
          </h2>
        </div>
        {d.fromRent != null && (
          <p className="text-[13px] text-ink/70">
            from <span className="tabular text-[17px] font-medium text-ink">{inr(d.fromRent)}</span>
            /bed
          </p>
        )}
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {d.summary.map((s) => (
          <li
            key={s.sharing}
            className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-background px-3.5 py-2.5"
          >
            <span className="flex items-center gap-2 text-[13px] text-ink">
              <BedDouble className="h-4 w-4 text-ink/50" aria-hidden />
              {SHARING_LABEL[s.sharing]}
            </span>
            <span className="text-right text-[12px] text-ink/60">
              <span
                className={s.bedsAvailable > 0 ? "font-medium text-emerald-700" : "text-ink/45"}
              >
                {s.bedsAvailable > 0 ? `${s.bedsAvailable} free` : "Full"}
              </span>
              <span className="block tabular text-ink/70">{inr(s.fromRent)}/bed</span>
            </span>
          </li>
        ))}
      </ul>

      <details className="group mt-3">
        <summary className="cursor-pointer text-[12px] font-medium text-ink/60 hover:text-ink">
          See all {d.units.length} room{d.units.length === 1 ? "" : "s"}
        </summary>
        <ul className="mt-2 divide-y divide-border/60">
          {d.units.map((u) => (
            <li
              key={u.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]"
            >
              <span className="text-ink">
                {u.label}
                <span className="ml-2 text-ink/50">{SHARING_LABEL[u.sharing]}</span>
              </span>
              <span className="flex items-center gap-3 text-ink/60">
                {u.attached_bath && (
                  <span className="inline-flex items-center gap-1">
                    <Bath className="h-3 w-3" aria-hidden /> Attached bath
                  </span>
                )}
                {u.ac && (
                  <span className="inline-flex items-center gap-1">
                    <Snowflake className="h-3 w-3" aria-hidden /> AC
                  </span>
                )}
                <span className="tabular">{inr(u.rent_per_bed)}/bed</span>
                <span className={u.beds_available > 0 ? "text-emerald-700" : "text-ink/40"}>
                  {u.beds_available}/{u.beds_total} free
                </span>
              </span>
              {u.notes && <span className="w-full text-[11.5px] text-ink/50">{u.notes}</span>}
            </li>
          ))}
        </ul>
      </details>
      <p className="mt-3 text-[11px] text-ink/45">
        Availability is updated by the owner. Confirm before visiting.
      </p>
    </section>
  );
}
