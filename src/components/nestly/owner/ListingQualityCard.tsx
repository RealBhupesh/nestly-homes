import { useState } from "react";
import { ChevronDown, Lightbulb } from "lucide-react";
import {
  scoreListing,
  type QualityEngagement,
  type QualityListing,
  type QualitySignals,
  type QualityUnits,
} from "@/lib/listing-quality";

interface Props {
  listing: QualityListing;
  photosCount: number;
  units?: QualityUnits | null;
  engagement?: QualityEngagement | null;
  signals?: QualitySignals;
  /** Compact: score ring + top nudge, expandable (dashboard cards). */
  compact?: boolean;
  className?: string;
}

const GRADE_COLOR = {
  great: "text-emerald-600",
  good: "text-emerald-600",
  fair: "text-amber-600",
  poor: "text-red-600",
} as const;
const GRADE_LABEL = {
  great: "Great",
  good: "Good",
  fair: "Needs work",
  poor: "Incomplete",
} as const;

function Ring({
  score,
  grade,
  size = 44,
}: {
  score: number;
  grade: keyof typeof GRADE_COLOR;
  size?: number;
}) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={GRADE_COLOR[grade]}
      aria-hidden
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.15}
        strokeWidth={4}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - score / 100)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        className="fill-current text-[12px] font-semibold"
        style={{ fontSize: size * 0.3 }}
      >
        {score}
      </text>
    </svg>
  );
}

/** Listing quality score (0–100) with prioritized "what to fix next" nudges. */
export function ListingQualityCard({
  listing,
  photosCount,
  units,
  engagement,
  signals,
  compact,
  className = "",
}: Props) {
  const [open, setOpen] = useState(false);
  const q = scoreListing(listing, photosCount, units, engagement, signals);

  if (compact) {
    const top = q.nudges[0];
    return (
      <div className={`rounded-xl border border-border/60 bg-background ${className}`}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex w-full items-center gap-3 p-2.5 text-left"
        >
          <Ring score={q.score} grade={q.grade} size={36} />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-medium text-ink">
              Quality · {GRADE_LABEL[q.grade]}
            </span>
            <span className="block truncate text-[11px] text-ink/55">
              {top ? `+${top.gain}: ${top.message}` : "Everything's in place."}
            </span>
          </span>
          {q.nudges.length > 0 && (
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-ink/40 transition ${open ? "rotate-180" : ""}`}
            />
          )}
        </button>
        {open && q.nudges.length > 0 && (
          <ul className="space-y-1.5 border-t border-border/60 px-3 py-2.5">
            {q.nudges.map((n) => (
              <li key={n.id} className="flex gap-2 text-[11.5px] text-ink/70">
                <span className="tabular w-7 shrink-0 font-medium text-ink">+{n.gain}</span>
                <span>{n.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label="Listing quality"
      className={`rounded-2xl border border-black/10 bg-white p-5 ${className}`}
    >
      <div className="flex items-center gap-3">
        <Ring score={q.score} grade={q.grade} size={52} />
        <div>
          <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-black/45">
            Listing quality
          </p>
          <p className="text-[15px] font-medium text-black">{GRADE_LABEL[q.grade]}</p>
        </div>
      </div>
      {q.insight && (
        <p className="mt-3 flex gap-1.5 rounded-lg bg-amber-50 p-2.5 text-[11.5px] text-amber-800">
          <Lightbulb className="mt-px h-3.5 w-3.5 shrink-0" /> {q.insight}
        </p>
      )}
      {q.nudges.length === 0 ? (
        <p className="mt-3 text-[12px] text-black/55">Everything's in place. Nice work.</p>
      ) : (
        <>
          <p className="mt-4 text-[11px] font-medium uppercase tracking-[0.14em] text-black/45">
            Fix next
          </p>
          <ol className="mt-2 space-y-2">
            {q.nudges.slice(0, open ? undefined : 4).map((n) => (
              <li key={n.id} className="flex gap-2 text-[12px] leading-snug text-black/70">
                <span className="tabular w-8 shrink-0 font-medium text-black">+{n.gain}</span>
                <span>{n.message}</span>
              </li>
            ))}
          </ol>
          {q.nudges.length > 4 && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="mt-2 text-[11.5px] font-medium text-black/55 underline underline-offset-4 hover:text-black"
            >
              {open ? "Show less" : `Show all ${q.nudges.length}`}
            </button>
          )}
        </>
      )}
      <p className="mt-4 text-[10.5px] leading-relaxed text-black/40">
        Score is a guide based on what seekers usually look for.
      </p>
    </section>
  );
}
