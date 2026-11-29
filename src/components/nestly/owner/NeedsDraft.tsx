import { useState } from "react";
import { Loader2 } from "lucide-react";

/** Shown in place of listing-bound tools (rooms, video, camera) until a draft exists. */
export function NeedsDraft({
  what,
  ensureListing,
}: {
  what: string;
  ensureListing: () => Promise<string>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-black/15 bg-white p-4">
      <p className="text-[12.5px] text-black/60">Start a draft first to add {what}.</p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await ensureListing();
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-1.5 rounded-full border border-black/15 px-3.5 py-1.5 text-[12.5px] font-medium text-black transition hover:border-black disabled:opacity-40"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Start draft
      </button>
    </div>
  );
}
