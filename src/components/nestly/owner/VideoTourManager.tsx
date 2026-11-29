import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Film, Loader2, Trash2, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  deleteListingVideo,
  getMyListingVideo,
  saveListingVideo,
  VIDEO_BUCKET,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_SECONDS,
  VIDEO_MIME_TYPES,
  type ListingVideo,
} from "@/lib/video-tours.functions";
import { FEATURE_SOON, isUnavailable } from "@/lib/supply-db";
import { NeedsDraft } from "./NeedsDraft";

const EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

/** Read duration and grab a poster frame (WebP) from a local video file. */
async function inspectVideo(file: File): Promise<{ duration: number; poster: Blob | null }> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("This video format can't be read in your browser."));
    });
    let duration = video.duration;
    if (!Number.isFinite(duration)) {
      // Some webm files report Infinity until seeked to the end.
      video.currentTime = 1e7;
      await new Promise((r) => (video.ontimeupdate = r));
      duration = video.duration;
    }
    let poster: Blob | null = null;
    try {
      video.currentTime = Math.min(1, duration / 2);
      await new Promise<void>((r) => (video.onseeked = () => r()));
      const w = Math.min(1280, video.videoWidth || 1280);
      const h = Math.round((w / (video.videoWidth || 16)) * (video.videoHeight || 9));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")?.drawImage(video, 0, 0, w, h);
      poster = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.8));
      if (poster && poster.type !== "image/webp") {
        poster = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.8));
      }
    } catch {
      poster = null;
    }
    return { duration, poster };
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Props {
  userId: string;
  listingId?: string;
  ensureListing: () => Promise<string>;
  onChange?: (hasVideo: boolean) => void;
}

/** Owner: upload / replace / remove a ≤60 s walkthrough video. */
export function VideoTourManager({ userId, listingId, ensureListing, onChange }: Props) {
  const load = useServerFn(getMyListingVideo);
  const save = useServerFn(saveListingVideo);
  const remove = useServerFn(deleteListingVideo);
  const fileRef = useRef<HTMLInputElement>(null);
  const [video, setVideo] = useState<ListingVideo | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [busy, setBusy] = useState<null | "upload" | "delete">(null);
  const [step, setStep] = useState<string>("");

  useEffect(() => {
    if (!listingId) return;
    let alive = true;
    load({ data: { listingId } })
      .then((res) => {
        if (!alive) return;
        if (isUnavailable(res)) return setState("unavailable");
        setVideo(res);
        onChange?.(Boolean(res));
        setState("ready");
      })
      .catch(() => alive && setState("error"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  async function onFile(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = "";
    if (!file || !listingId) return;
    const mime = file.type.toLowerCase();
    if (!(VIDEO_MIME_TYPES as readonly string[]).includes(mime)) {
      toast.error("Use an MP4, WebM or MOV video.");
      return;
    }
    if (file.size > VIDEO_MAX_BYTES) {
      toast.error("Video is larger than 50 MB. Trim it or record at a lower resolution.");
      return;
    }
    setBusy("upload");
    const uploaded: string[] = [];
    try {
      setStep("Checking video…");
      const { duration, poster } = await inspectVideo(file);
      if (!Number.isFinite(duration) || duration <= 0)
        throw new Error("Couldn't read the video length.");
      if (duration > VIDEO_MAX_SECONDS + 0.5) {
        throw new Error(
          `Video is ${Math.round(duration)} s — keep it to ${VIDEO_MAX_SECONDS} s or less.`,
        );
      }
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const path = `${userId}/${listingId}/tour-${stamp}.${EXT[mime]}`;
      setStep("Uploading video…");
      const up = await supabase.storage
        .from(VIDEO_BUCKET)
        .upload(path, file, { contentType: mime, cacheControl: "31536000", upsert: false });
      if (up.error) {
        if (/bucket not found/i.test(up.error.message)) {
          setState("unavailable");
          return;
        }
        throw new Error(up.error.message);
      }
      uploaded.push(path);
      let posterPath: string | null = null;
      if (poster) {
        const pp = `${userId}/${listingId}/poster-${stamp}.${poster.type === "image/webp" ? "webp" : "jpg"}`;
        const pu = await supabase.storage
          .from(VIDEO_BUCKET)
          .upload(pp, poster, {
            contentType: poster.type,
            cacheControl: "31536000",
            upsert: false,
          });
        if (!pu.error) {
          posterPath = pp;
          uploaded.push(pp);
        }
      }
      setStep("Saving…");
      const res = await save({
        data: {
          listingId,
          path,
          posterPath,
          durationS: duration,
          sizeBytes: file.size,
          mimeType: mime as (typeof VIDEO_MIME_TYPES)[number],
        },
      });
      if (isUnavailable(res)) {
        await supabase.storage.from(VIDEO_BUCKET).remove(uploaded);
        setState("unavailable");
        return;
      }
      uploaded.length = 0;
      setVideo(res);
      onChange?.(true);
      toast.success("Video tour added");
    } catch (e) {
      if (uploaded.length) await supabase.storage.from(VIDEO_BUCKET).remove(uploaded);
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(null);
      setStep("");
    }
  }

  async function onDelete() {
    if (!listingId || !confirm("Remove the video tour?")) return;
    setBusy("delete");
    try {
      await remove({ data: { listingId } });
      setVideo(null);
      onChange?.(false);
      toast.success("Video removed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not remove the video");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border-t border-black/[0.08] pt-6">
      <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-black/45">
        Video tour · optional
      </p>
      <h4 className="mt-1.5 text-[16px] font-medium leading-snug text-black">
        60-second walkthrough
      </h4>
      <p className="mt-1 max-w-[52ch] text-[12.5px] leading-relaxed text-black/55">
        Walk through slowly with your phone held horizontally. Up to {VIDEO_MAX_SECONDS} s and 50 MB
        (MP4, WebM or MOV). Shown on your listing once it's published.
      </p>

      <div className="mt-4">
        {!listingId ? (
          <NeedsDraft what="a video tour" ensureListing={ensureListing} />
        ) : state === "loading" ? (
          <p className="flex items-center gap-2 text-[12.5px] text-black/50">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
          </p>
        ) : state === "unavailable" ? (
          <p className="rounded-xl border border-dashed border-black/15 bg-white p-4 text-[12.5px] text-black/55">
            {FEATURE_SOON}
          </p>
        ) : state === "error" ? (
          <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-[12.5px] text-red-700">
            Couldn't load the video. Refresh to try again.
          </p>
        ) : (
          <div className="space-y-3">
            {video && (
              <div className="overflow-hidden rounded-xl border border-black/10 bg-black">
                <video
                  src={video.url}
                  poster={video.posterUrl ?? undefined}
                  controls
                  preload="metadata"
                  playsInline
                  className="aspect-video w-full"
                  aria-label="Your video tour"
                />
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-black transition hover:border-black disabled:opacity-40"
              >
                {busy === "upload" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : video ? (
                  <Film className="h-3.5 w-3.5" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {busy === "upload"
                  ? step || "Uploading…"
                  : video
                    ? "Replace video"
                    : "Upload video"}
              </button>
              {video && (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={onDelete}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] text-red-600 transition hover:bg-red-50 disabled:opacity-40"
                >
                  {busy === "delete" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Remove
                </button>
              )}
              {video && (
                <span className="text-[11.5px] text-black/45">{Math.round(video.durationS)} s</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
