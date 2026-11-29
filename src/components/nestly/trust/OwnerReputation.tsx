import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { BadgeCheck, Clock, MessageCircle, Star } from "lucide-react";
import { getOwnerReputation, type OwnerReputation as Rep } from "@/lib/reputation.functions";

function formatMinutes(m: number): string {
  if (m < 60) return `${Math.max(1, Math.round(m))} min`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)} hr`;
  return `${Math.round(h / 24)} day${Math.round(h / 24) === 1 ? "" : "s"}`;
}

function memberSince(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

/**
 * Owner trust card for the listing page. Pass `listingId` (preferred: the
 * public listing payload doesn't expose owner IDs) or `ownerId`.
 * Renders nothing for demo listings or when data can't be loaded.
 */
export function OwnerReputation({
  ownerId,
  listingId,
  className = "",
}: {
  ownerId?: string;
  listingId?: string;
  className?: string;
}) {
  const fetchRep = useServerFn(getOwnerReputation);
  const [rep, setRep] = useState<Rep | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    if (!ownerId && !listingId) {
      setRep(null);
      return;
    }
    setRep(undefined);
    fetchRep({ data: { ownerId, listingId } })
      .then((r) => alive && setRep(r))
      .catch(() => alive && setRep(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, listingId]);

  if (rep === undefined) {
    return (
      <div
        className={`h-28 animate-pulse rounded-2xl bg-ink/[0.05] ${className}`}
        aria-busy="true"
        aria-label="Loading owner reputation"
      />
    );
  }
  if (rep === null) return null;

  const since = memberSince(rep.memberSince);
  const sub: [string, number | null][] = [
    ["Owner behaviour", rep.avgOwner],
    ["Accuracy vs listing", rep.avgAccuracy],
    ["Maintenance", rep.avgMaintenance],
    ["Deposit returned fairly", rep.avgDeposit],
  ];

  return (
    <section
      aria-label="About the owner"
      className={`rounded-2xl border border-ink/[0.08] bg-background p-4 ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">
            About the owner
          </p>
          <p className="mt-1 flex items-center gap-1.5 truncate text-[15px] font-semibold text-ink">
            {rep.displayName?.split(" ")[0] || "Owner"}
            {rep.verified && (
              <span className="inline-flex items-center gap-1 rounded-full bg-teal/15 px-2 py-0.5 text-[10.5px] font-semibold text-teal">
                <BadgeCheck className="h-3 w-3" aria-hidden /> Verified owner
              </span>
            )}
          </p>
          {since && <p className="mt-0.5 text-[12px] text-ink/55">On Nestly since {since}</p>}
        </div>
        {rep.avgRating != null && (
          <div className="shrink-0 text-right">
            <p className="flex items-center justify-end gap-1 text-[15px] font-semibold text-ink tabular">
              <Star className="h-4 w-4 fill-coral text-coral" aria-hidden />
              {rep.avgRating.toFixed(1)}
            </p>
            <p className="text-[11px] text-ink/50">
              {rep.reviewCount} review{rep.reviewCount === 1 ? "" : "s"}
            </p>
          </div>
        )}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 text-[12px]">
        <div className="rounded-xl bg-ink/[0.03] p-3">
          <dt className="flex items-center gap-1 text-ink/55">
            <MessageCircle className="h-3.5 w-3.5" aria-hidden /> Response rate
          </dt>
          <dd className="mt-1 text-[14px] font-semibold text-ink tabular">
            {rep.responseRate == null
              ? "Not enough chats yet"
              : `${Math.round(rep.responseRate * 100)}%`}
          </dd>
        </div>
        <div className="rounded-xl bg-ink/[0.03] p-3">
          <dt className="flex items-center gap-1 text-ink/55">
            <Clock className="h-3.5 w-3.5" aria-hidden /> Typical reply
          </dt>
          <dd className="mt-1 text-[14px] font-semibold text-ink tabular">
            {rep.medianResponseMinutes == null
              ? "—"
              : `within ${formatMinutes(rep.medianResponseMinutes)}`}
          </dd>
        </div>
      </dl>

      {sub.some(([, v]) => v != null) && (
        <ul className="mt-3 space-y-1 text-[12px] text-ink/65">
          {sub
            .filter(([, v]) => v != null)
            .map(([label, v]) => (
              <li key={label} className="flex justify-between">
                <span>{label}</span>
                <span className="font-semibold text-ink tabular">
                  {(v as number).toFixed(1)} / 5
                </span>
              </li>
            ))}
        </ul>
      )}
      {rep.responseRate != null && (
        <p className="mt-3 text-[11px] text-ink/45">
          Based on {rep.conversationsConsidered} conversations in the last 6 months.
        </p>
      )}
    </section>
  );
}
