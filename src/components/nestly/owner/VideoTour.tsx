import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { getListingVideo, type ListingVideo } from "@/lib/video-tours.functions";
import { isUnavailable } from "@/lib/supply-db";

/**
 * Public video walkthrough for a published listing. Lazy: fetches signed URLs
 * only when scrolled near, and loads the video file only after "Play".
 * Renders nothing when there's no video. (No captions: owner walkthroughs
 * are usually silent/ambient.)
 */
export function VideoTour({
  listingId,
  className = "",
}: {
  listingId: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  const { data, isLoading } = useQuery({
    queryKey: ["listing-video", listingId],
    queryFn: () => getListingVideo({ data: { listingId } }),
    enabled: near,
    staleTime: 30 * 60_000, // signed URLs last 60 min
  });

  const video = data && !isUnavailable(data) ? (data as ListingVideo) : null;
  if (near && !isLoading && !video) return <div ref={ref} hidden />;

  return (
    <section ref={ref} aria-label="Video tour" className={className}>
      {!video ? (
        // Tiny sentinel only: most listings have no video, so a large skeleton
        // here would flash and collapse (layout shift).
        <div className="h-px w-full" aria-hidden />
      ) : (
        <>
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-medium text-ink">Video tour</h2>
            <span className="text-[12px] text-ink/50">
              {Math.round(video.durationS)} s walkthrough
            </span>
          </div>
          <div className="mt-3 overflow-hidden rounded-2xl border border-border/60 bg-black">
            {playing ? (
              <video
                src={video.url}
                poster={video.posterUrl ?? undefined}
                controls
                autoPlay
                playsInline
                preload="auto"
                className="aspect-video w-full"
              />
            ) : (
              <button
                type="button"
                onClick={() => setPlaying(true)}
                className="group relative block aspect-video w-full"
                aria-label="Play video tour"
              >
                {video.posterUrl ? (
                  <img
                    src={video.posterUrl}
                    alt="Video tour preview"
                    loading="lazy"
                    className="h-full w-full object-cover opacity-90"
                  />
                ) : (
                  <span className="block h-full w-full bg-ink" />
                )}
                <span className="absolute inset-0 grid place-items-center">
                  <span className="grid h-14 w-14 place-items-center rounded-full bg-white/90 text-ink shadow-lg transition group-hover:scale-105">
                    <Play className="ml-0.5 h-6 w-6" fill="currentColor" />
                  </span>
                </span>
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] text-ink/45">Recorded and uploaded by the owner.</p>
        </>
      )}
    </section>
  );
}
