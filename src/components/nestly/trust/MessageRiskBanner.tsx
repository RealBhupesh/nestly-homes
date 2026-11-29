import { AlertTriangle } from "lucide-react";

/**
 * Warning shown above/below a message that our scam rules flagged.
 * Pass the reasons from assessMessageRisk (or messages.risk_reasons).
 */
export function MessageRiskBanner({
  reasons,
  className = "",
  onReport,
}: {
  reasons: string[] | null | undefined;
  className?: string;
  onReport?: () => void;
}) {
  if (!reasons || reasons.length === 0) return null;
  return (
    <div
      role="note"
      className={`rounded-xl border border-coral/30 bg-coral/[0.07] px-3 py-2 text-[12px] text-ink ${className}`}
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="h-3.5 w-3.5 text-coral" aria-hidden />
        This message looks like a common rental scam
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink/70">
        {reasons.slice(0, 4).map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="mt-1 text-ink/60">
        Don't pay anything before visiting the home in person, and keep the conversation on
        Nestly.
        {onReport && (
          <>
            {" "}
            <button
              type="button"
              onClick={onReport}
              className="font-semibold text-coral underline-offset-2 hover:underline"
            >
              Report
            </button>
          </>
        )}
      </p>
    </div>
  );
}
