// Pure rules for "Taken on-site via Nestly camera" photos.
// A photo is verified only when it was captured with the in-app camera
// within VERIFY_RADIUS_M of the listing's pinned location, within the last
// VERIFY_MAX_AGE_DAYS, and uploaded shortly after capture.

export const VERIFY_RADIUS_M = 300;
export const VERIFY_MAX_AGE_DAYS = 30;
/** Max allowed gap between the claimed capture time and the server-side upload time. */
export const VERIFY_MAX_UPLOAD_GAP_MIN = 20;
/** GPS fixes worse than this can't place a photo within the radius meaningfully. */
export const VERIFY_MAX_ACCURACY_M = 250;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Great-circle distance in metres (haversine). */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export interface VerifyInput {
  listing: { lat: number | null | undefined; lng: number | null | undefined };
  capture: { lat: number; lng: number; accuracy?: number | null; capturedAt: string | Date };
  /** Server-side upload time of the photo row (listing_photos.created_at). */
  uploadedAt: string | Date;
  now?: Date;
}

export interface VerifyResult {
  verified: boolean;
  distanceM: number | null;
  reason: string | null;
}

export function evaluatePhotoVerification(input: VerifyInput): VerifyResult {
  const now = input.now ?? new Date();
  const { listing, capture } = input;
  if (typeof listing.lat !== "number" || typeof listing.lng !== "number") {
    return {
      verified: false,
      distanceM: null,
      reason: "Pin the listing's location on the map first.",
    };
  }
  const distanceM = Math.round(
    distanceMeters({ lat: listing.lat, lng: listing.lng }, { lat: capture.lat, lng: capture.lng }),
  );
  const captured = new Date(capture.capturedAt).getTime();
  const uploaded = new Date(input.uploadedAt).getTime();
  if (!Number.isFinite(captured) || !Number.isFinite(uploaded)) {
    return { verified: false, distanceM, reason: "Missing capture time." };
  }
  if (captured > now.getTime() + CLOCK_SKEW_MS) {
    return { verified: false, distanceM, reason: "Capture time is in the future." };
  }
  if (now.getTime() - captured > VERIFY_MAX_AGE_DAYS * 86_400_000) {
    return {
      verified: false,
      distanceM,
      reason: `Photo is older than ${VERIFY_MAX_AGE_DAYS} days.`,
    };
  }
  const gap = uploaded - captured;
  if (gap < -CLOCK_SKEW_MS || gap > VERIFY_MAX_UPLOAD_GAP_MIN * 60_000) {
    return {
      verified: false,
      distanceM,
      reason: "Photo wasn't uploaded right after it was taken.",
    };
  }
  if (capture.accuracy != null && capture.accuracy > VERIFY_MAX_ACCURACY_M) {
    return {
      verified: false,
      distanceM,
      reason: `Location fix too rough (±${Math.round(capture.accuracy)} m). Try again outdoors or near a window.`,
    };
  }
  if (distanceM > VERIFY_RADIUS_M) {
    return {
      verified: false,
      distanceM,
      reason: `Taken ${distanceM} m from the pinned location (limit ${VERIFY_RADIUS_M} m).`,
    };
  }
  return { verified: true, distanceM, reason: null };
}
