import { useQuery } from "@tanstack/react-query";
import { Camera } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getVerifiedPhotos, type VerifiedPhotosSummary } from "@/lib/photo-verification.functions";
import { VERIFY_RADIUS_M } from "@/lib/photo-verification";
import { isUnavailable } from "@/lib/supply-db";

const EMPTY: VerifiedPhotosSummary = {
  photoIds: [],
  photoUrls: [],
  count: 0,
  latestCapturedAt: null,
};

/**
 * Verified (on-site camera) photos of a published listing. Use `photoUrls` /
 * `photoIds` to mark individual images in a gallery.
 */
export function useVerifiedPhotos(listingId: string): VerifiedPhotosSummary & { loading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: ["verified-photos", listingId],
    queryFn: () => getVerifiedPhotos({ data: { listingId } }),
    staleTime: 5 * 60_000,
  });
  if (!data || isUnavailable(data)) return { ...EMPTY, loading: isLoading };
  return { ...(data as VerifiedPhotosSummary), loading: false };
}

/** Small honest badge: "N photos taken on-site via Nestly camera". Renders nothing when there are none. */
export function VerifiedPhotosBadge({
  listingId,
  className = "",
}: {
  listingId: string;
  className?: string;
}) {
  const { count, latestCapturedAt } = useVerifiedPhotos(listingId);
  if (count === 0) return null;
  const when = latestCapturedAt
    ? new Date(latestCapturedAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`inline-flex items-center gap-1.5 rounded-full border border-emerald-600/25 bg-emerald-50 px-2.5 py-1 text-[11.5px] font-medium text-emerald-800 transition hover:border-emerald-600/50 ${className}`}
        >
          <Camera className="h-3.5 w-3.5" aria-hidden />
          {count} photo{count === 1 ? "" : "s"} taken on-site via Nestly camera
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 text-[12.5px] leading-relaxed text-ink/75">
        <p className="font-medium text-ink">What this means</p>
        <p className="mt-1">
          The owner took {count === 1 ? "this photo" : "these photos"} with the in-app camera within{" "}
          {VERIFY_RADIUS_M} m of the listing's pinned location
          {when ? `, most recently on ${when}` : ""}.
        </p>
        <p className="mt-2 text-ink/55">
          It shows where and when the photos were taken. It isn't a guarantee of the property's
          current condition — always visit before paying anything.
        </p>
      </PopoverContent>
    </Popover>
  );
}
