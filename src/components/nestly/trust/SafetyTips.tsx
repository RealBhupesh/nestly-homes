import { useState } from "react";
import { ChevronDown, ShieldAlert } from "lucide-react";

const LISTING_TIPS = [
  {
    t: "Never pay before you visit",
    d: "No token, advance, \"booking amount\" or deposit until you've seen the home in person and met the owner.",
  },
  {
    t: "Be wary of UPI / QR requests from strangers",
    d: "Scanning a QR code or approving a UPI \"collect\" request sends money out of your account — it never receives money.",
  },
  {
    t: "\"I'm in the army / abroad, I'll courier the keys\"",
    d: "This is a classic rental scam. A genuine owner or their representative will show you the home.",
  },
  {
    t: "Too cheap to be true usually is",
    d: "A rent far below similar homes nearby is a common bait. Compare with other listings in the area.",
  },
  {
    t: "Check the paperwork",
    d: "Ask to see proof of ownership (e.g. index II / property tax bill) and sign a registered leave & licence agreement.",
  },
  {
    t: "Keep the chat on Nestly",
    d: "Messages on Nestly can be reported and reviewed. Scammers push you to WhatsApp quickly to avoid that.",
  },
];

const INBOX_TIPS = LISTING_TIPS.filter((_, i) => [0, 1, 2, 5].includes(i));

/**
 * Honest scam-avoidance advice for renters.
 * variant="listing" (full list, collapsible on mobile) or "inbox" (compact).
 */
export function SafetyTips({
  variant = "listing",
  className = "",
  onReport,
}: {
  variant?: "listing" | "inbox";
  className?: string;
  /** Optional: show a "Report" action (e.g. opens the existing ReportDialog). */
  onReport?: () => void;
}) {
  const tips = variant === "inbox" ? INBOX_TIPS : LISTING_TIPS;
  const [open, setOpen] = useState(variant === "listing");
  return (
    <aside
      aria-labelledby="safety-tips-title"
      className={`rounded-2xl border border-ink/[0.08] bg-cream/40 p-4 ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-coral" aria-hidden />
          <span id="safety-tips-title" className="text-[13px] font-semibold text-ink">
            Stay safe while renting
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 text-ink/50 transition ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && (
        <>
          <ul className="mt-3 space-y-2.5">
            {tips.map((tip) => (
              <li key={tip.t} className="text-[12.5px] leading-relaxed text-ink/70">
                <span className="font-semibold text-ink">{tip.t}.</span> {tip.d}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] text-ink/50">
            Nestly never asks you to pay an owner through chat. Lost money to a scam? Call the
            national cyber-crime helpline <strong>1930</strong> or report at{" "}
            <a
              href="https://cybercrime.gov.in"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-ink"
            >
              cybercrime.gov.in
            </a>
            .
          </p>
          {onReport && (
            <button
              type="button"
              onClick={onReport}
              className="mt-3 rounded-full border border-ink/10 px-3 py-1.5 text-[12px] font-medium text-ink hover:border-ink/30"
            >
              Report something suspicious
            </button>
          )}
        </>
      )}
    </aside>
  );
}
