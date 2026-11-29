// Listing quality score: a pure, deterministic 0–100 score plus prioritized
// nudges telling the owner what to fix first. No I/O — safe on client/server.

export interface QualityListing {
  description?: string | null;
  cover_photo_url?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  amenities?: readonly string[] | null;
  deposit_amount?: number | null;
  available_from?: string | null;
  property_type?: string | null;
  mode?: "rent" | "sale" | string | null;
}

export interface QualitySignals {
  ownerVerified?: boolean;
  hasVideo?: boolean;
  verifiedPhotos?: number;
}

export interface QualityUnits {
  count: number;
}

export interface QualityEngagement {
  views?: number;
  likes?: number;
  messages?: number;
}

export type QualityCheckId =
  | "photos"
  | "cover"
  | "description"
  | "location"
  | "amenities"
  | "deposit"
  | "available_from"
  | "verified_owner"
  | "video"
  | "verified_photos"
  | "units";

export interface QualityCheck {
  id: QualityCheckId;
  label: string;
  weight: number;
  earned: number;
  passed: boolean;
  nudge: string;
}

export interface QualityResult {
  score: number;
  grade: "great" | "good" | "fair" | "poor";
  checks: QualityCheck[];
  /** Failing checks, biggest point gain first. */
  nudges: Array<{ id: QualityCheckId; message: string; gain: number }>;
  /** Optional one-line observation from engagement numbers. */
  insight: string | null;
}

export const QUALITY_TARGETS = {
  photos: 5,
  descriptionChars: 300,
  amenities: 5,
} as const;

const UNIT_TYPES = new Set(["pg", "room"]);

export function scoreListing(
  listing: QualityListing,
  photosCount: number,
  units?: QualityUnits | null,
  engagement?: QualityEngagement | null,
  signals: QualitySignals = {},
): QualityResult {
  const photos = Math.max(0, Math.floor(photosCount || 0));
  const descLen = (listing.description ?? "").trim().length;
  const amenities = (listing.amenities ?? []).length;
  const pinned =
    typeof listing.latitude === "number" &&
    typeof listing.longitude === "number" &&
    Number.isFinite(listing.latitude) &&
    Number.isFinite(listing.longitude);
  const isRent = (listing.mode ?? "rent") === "rent";

  const checks: QualityCheck[] = [];
  const add = (
    id: QualityCheckId,
    label: string,
    weight: number,
    fraction: number,
    nudge: string,
  ) => {
    const f = Math.max(0, Math.min(1, fraction));
    checks.push({ id, label, weight, earned: weight * f, passed: f >= 1, nudge });
  };

  add(
    "photos",
    `${QUALITY_TARGETS.photos}+ photos`,
    20,
    photos / QUALITY_TARGETS.photos,
    photos === 0
      ? `Add at least ${QUALITY_TARGETS.photos} photos — listings without photos rarely get messages.`
      : `Add ${QUALITY_TARGETS.photos - photos} more photo${QUALITY_TARGETS.photos - photos === 1 ? "" : "s"} (every room, kitchen, bathroom, view).`,
  );
  add(
    "cover",
    "Cover photo set",
    5,
    listing.cover_photo_url ? 1 : 0,
    "Pick your brightest photo as the cover.",
  );
  add(
    "description",
    `Description ${QUALITY_TARGETS.descriptionChars}+ characters`,
    15,
    descLen / QUALITY_TARGETS.descriptionChars,
    descLen === 0
      ? "Write a description: sunlight, neighbours, commute, house rules."
      : `Expand the description by about ${Math.max(0, QUALITY_TARGETS.descriptionChars - descLen)} characters.`,
  );
  add(
    "location",
    "Location pinned",
    10,
    pinned ? 1 : 0,
    "Drop a pin on the map so seekers can check their commute.",
  );
  add(
    "amenities",
    `${QUALITY_TARGETS.amenities}+ amenities`,
    10,
    amenities / QUALITY_TARGETS.amenities,
    `Tick at least ${QUALITY_TARGETS.amenities} amenities (Wi-Fi, geyser, parking…).`,
  );
  add(
    "deposit",
    isRent ? "Deposit set" : "Booking amount set",
    5,
    listing.deposit_amount != null ? 1 : 0,
    isRent
      ? "State the deposit up front — it's the #1 question tenants ask."
      : "State the booking amount up front.",
  );
  add(
    "available_from",
    "Available-from date",
    5,
    listing.available_from ? 1 : 0,
    "Add an available-from date.",
  );
  add(
    "verified_owner",
    "Verified owner",
    10,
    signals.ownerVerified ? 1 : 0,
    "Verify your identity to get the Verified owner badge.",
  );
  add(
    "video",
    "Video tour",
    10,
    signals.hasVideo ? 1 : 0,
    "Upload a 60-second walkthrough video.",
  );
  add(
    "verified_photos",
    "On-site camera photos",
    10,
    (signals.verifiedPhotos ?? 0) > 0 ? 1 : 0,
    "Take a few photos on-site with the Nestly camera to earn the on-site badge.",
  );
  if (listing.property_type && UNIT_TYPES.has(listing.property_type)) {
    add(
      "units",
      "Rooms & beds listed",
      10,
      (units?.count ?? 0) > 0 ? 1 : 0,
      "List your rooms and beds so seekers see live bed availability.",
    );
  }

  const possible = checks.reduce((n, c) => n + c.weight, 0);
  const earned = checks.reduce((n, c) => n + c.earned, 0);
  const score = possible > 0 ? Math.round((earned / possible) * 100) : 0;

  const nudges = checks
    .filter((c) => !c.passed)
    .map((c) => ({
      id: c.id,
      message: c.nudge,
      gain: possible > 0 ? Math.round(((c.weight - c.earned) / possible) * 100) : 0,
    }))
    .sort((a, b) => b.gain - a.gain);

  let insight: string | null = null;
  const views = engagement?.views ?? 0;
  const messages = engagement?.messages ?? 0;
  if (views >= 30 && messages === 0) {
    insight = `${views} views but no messages yet — ${score < 70 ? "the fixes below usually help" : "consider reviewing the price"}.`;
  } else if (views >= 50 && messages > 0 && messages / views < 0.02) {
    insight = "Plenty of views, few messages — sharper photos and a clear deposit usually help.";
  }

  const grade = score >= 85 ? "great" : score >= 65 ? "good" : score >= 40 ? "fair" : "poor";
  return { score, grade, checks, nudges, insight };
}
