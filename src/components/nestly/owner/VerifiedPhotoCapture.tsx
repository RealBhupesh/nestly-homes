import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Camera, CheckCircle2, Loader2, MapPin, XCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { recordPhotoVerification } from "@/lib/photo-verification.functions";
import { VERIFY_RADIUS_M, VERIFY_MAX_AGE_DAYS } from "@/lib/photo-verification";
import { fitWithin, WEBP_QUALITY } from "@/lib/image-upload";
import { FEATURE_SOON, isUnavailable } from "@/lib/supply-db";

interface Fix {
  lat: number;
  lng: number;
  accuracy: number | null;
}

interface Shot {
  key: string;
  preview: string;
  status: "uploading" | "verified" | "rejected" | "error";
  reason?: string | null;
}

interface Props {
  listingId: string;
  hasPin: boolean;
  /** Uploads a captured image as a normal listing photo; returns the new photo. */
  uploadCapturedPhoto: (blob: Blob) => Promise<{ id: string; url: string } | null>;
  onVerified?: () => void;
}

/**
 * "Take verified photos": in-app camera that records capture time + device
 * location. The server marks a photo verified only when it was captured
 * within 300 m of the listing pin, within the last 30 days, and uploaded
 * right away. Copy is deliberately modest: "Taken on-site via Nestly camera".
 */
export function VerifiedPhotoCapture({
  listingId,
  hasPin,
  uploadCapturedPhoto,
  onVerified,
}: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-black/10 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-md">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-black">
            <Camera className="h-4 w-4" strokeWidth={1.75} /> Take verified photos
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-black/55">
            Use your phone's camera at the property. Photos taken within {VERIFY_RADIUS_M} m of your
            pin get a "Taken on-site via Nestly camera" label. We use your location only for this
            check.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={!hasPin}
          title={hasPin ? undefined : "Pin your location first"}
          className="inline-flex items-center gap-1.5 rounded-full bg-black px-4 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-black/85 disabled:opacity-40"
        >
          <Camera className="h-3.5 w-3.5" /> Open camera
        </button>
      </div>
      {!hasPin && (
        <p className="mt-2 text-[11.5px] text-amber-700">
          Pin the property on the map (Location step) first.
        </p>
      )}
      {open && (
        <CaptureDialog
          listingId={listingId}
          onClose={() => setOpen(false)}
          uploadCapturedPhoto={uploadCapturedPhoto}
          onVerified={onVerified}
        />
      )}
    </div>
  );
}

function CaptureDialog({
  listingId,
  onClose,
  uploadCapturedPhoto,
  onVerified,
}: {
  listingId: string;
  onClose: () => void;
  uploadCapturedPhoto: Props["uploadCapturedPhoto"];
  onVerified?: () => void;
}) {
  const verify = useServerFn(recordPhotoVerification);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [camState, setCamState] = useState<"starting" | "live" | "fallback">("starting");
  const [shots, setShots] = useState<Shot[]>([]);
  const fixRef = useRef<Fix | null>(null);
  fixRef.current = fix;

  // Location
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("This device can't share its location, so photos can't be verified.");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) =>
        setFix({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        }),
      (err) =>
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied. Allow location to verify photos."
            : "Couldn't get your location yet. Move near a window and wait a moment.",
        ),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Camera
  useEffect(() => {
    let cancelled = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamState("fallback");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCamState("live");
      } catch {
        setCamState("fallback");
      }
    }
    start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => () => shots.forEach((s) => URL.revokeObjectURL(s.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const process = useCallback(
    async (blob: Blob, capturedAt: Date, method: "camera" | "file_capture") => {
      const f = fixRef.current;
      if (!f) {
        toast.error("Waiting for your location — try again in a moment.");
        return;
      }
      const key = Math.random().toString(36).slice(2);
      const preview = URL.createObjectURL(blob);
      setShots((s) => [{ key, preview, status: "uploading" }, ...s]);
      const set = (p: Partial<Shot>) =>
        setShots((s) => s.map((x) => (x.key === key ? { ...x, ...p } : x)));
      try {
        const photo = await uploadCapturedPhoto(blob);
        if (!photo) return set({ status: "error", reason: "Upload failed" });
        const res = await verify({
          data: {
            listingId,
            photoId: photo.id,
            capturedAt: capturedAt.toISOString(),
            lat: f.lat,
            lng: f.lng,
            accuracy: f.accuracy,
            method,
          },
        });
        if (isUnavailable(res)) return set({ status: "error", reason: FEATURE_SOON });
        set({ status: res.verified ? "verified" : "rejected", reason: res.reason });
        if (res.verified) onVerified?.();
      } catch (e) {
        set({ status: "error", reason: e instanceof Error ? e.message : "Something went wrong" });
      }
    },
    [listingId, uploadCapturedPhoto, verify, onVerified],
  );

  async function snap() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const capturedAt = new Date();
    const { width, height } = fitWithin(video.videoWidth, video.videoHeight);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/webp", WEBP_QUALITY),
    );
    const out =
      blob && blob.type === "image/webp"
        ? blob
        : await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (out) await process(out, capturedAt, "camera");
  }

  async function onFile(files: FileList | null) {
    const file = files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    // Gallery picks are usually old; lastModified is the best signal we have here.
    const capturedAt = new Date(file.lastModified || Date.now());
    if (Date.now() - capturedAt.getTime() > 2 * 60_000) {
      toast.error("Please take a new photo with the camera — older photos can't be verified.");
      return;
    }
    const { prepareImageForUpload } = await import("@/lib/image-upload");
    const blob = await prepareImageForUpload(file);
    await process(blob, capturedAt, "file_capture");
  }

  const verifiedCount = shots.filter((s) => s.status === "verified").length;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Take verified photos</DialogTitle>
          <DialogDescription>
            Stand inside or right outside the property. Each photo is checked against your pin (
            {VERIFY_RADIUS_M} m) and must be uploaded right away; labels apply for photos taken in
            the last {VERIFY_MAX_AGE_DAYS} days.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 text-[12px]" role="status" aria-live="polite">
          <MapPin className="h-3.5 w-3.5 text-black/50" />
          {fix ? (
            <span className="text-black/70">
              Location ready{fix.accuracy != null ? ` (±${Math.round(fix.accuracy)} m)` : ""}
            </span>
          ) : geoError ? (
            <span className="text-red-700">{geoError}</span>
          ) : (
            <span className="text-black/50">Getting your location…</span>
          )}
        </div>

        {camState !== "fallback" ? (
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video
              ref={videoRef}
              playsInline
              muted
              className="aspect-[4/3] w-full object-cover"
              aria-label="Camera preview"
            />
            {camState === "starting" && (
              <div className="absolute inset-0 grid place-items-center text-[12px] text-white/80">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-black/15 p-5 text-center text-[12.5px] text-black/60">
            Live camera isn't available in this browser. You can still open your phone camera:
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {camState === "live" ? (
            <button
              type="button"
              onClick={snap}
              disabled={!fix}
              className="inline-flex items-center gap-2 rounded-full bg-black px-5 py-2 text-[13px] font-medium text-white transition hover:bg-black/85 disabled:opacity-40"
            >
              <Camera className="h-4 w-4" /> Capture
            </button>
          ) : (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => onFile(e.target.files)}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={!fix || camState === "starting"}
                className="inline-flex items-center gap-2 rounded-full bg-black px-5 py-2 text-[13px] font-medium text-white transition hover:bg-black/85 disabled:opacity-40"
              >
                <Camera className="h-4 w-4" /> Open phone camera
              </button>
            </>
          )}
          <span className="text-[12px] text-black/55">
            {verifiedCount} verified · {shots.length} taken
          </span>
        </div>

        {shots.length > 0 && (
          <ul className="grid grid-cols-3 gap-2">
            {shots.map((s) => (
              <li
                key={s.key}
                className="relative overflow-hidden rounded-lg border border-black/10"
              >
                <img src={s.preview} alt="Captured" className="aspect-square w-full object-cover" />
                <div className="absolute inset-x-0 bottom-0 bg-black/65 px-1.5 py-1 text-[10.5px] text-white">
                  {s.status === "uploading" && (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" /> Checking…
                    </span>
                  )}
                  {s.status === "verified" && (
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3 text-emerald-300" /> On-site
                    </span>
                  )}
                  {(s.status === "rejected" || s.status === "error") && (
                    <span className="inline-flex items-start gap-1" title={s.reason ?? undefined}>
                      <XCircle className="mt-px h-3 w-3 shrink-0 text-amber-300" />
                      <span className="line-clamp-2">{s.reason ?? "Not verified"}</span>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-black/45">
          Unverified shots are still added as normal photos — remove any you don't want from the
          photo grid.
        </p>
      </DialogContent>
    </Dialog>
  );
}
