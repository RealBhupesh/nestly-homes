import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";

/**
 * "Boost this listing" link for a dashboard listing row. Only meaningful for
 * published listings; renders nothing otherwise.
 */
export function BoostListingButton({
  listingId,
  status,
  className,
}: {
  listingId: string;
  status: string;
  className?: string;
}) {
  if (status !== "published") return null;
  return (
    <Link
      to={"/dashboard/boost" as never}
      search={{ listingId } as never}
      className={
        className ??
        "inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-[12px] font-medium text-ink/80 transition hover:border-ink/30 hover:text-ink"
      }
      aria-label="Boost this listing"
    >
      <Sparkles className="h-3.5 w-3.5" /> Boost
    </Link>
  );
}
