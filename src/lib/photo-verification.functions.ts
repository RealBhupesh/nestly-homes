import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  distanceMeters,
  evaluatePhotoVerification,
  VERIFY_RADIUS_M,
} from "@/lib/photo-verification";
import {
  adminDb,
  assertListingOwner,
  isMissingRelation,
  UNAVAILABLE,
  type Unavailable,
} from "@/lib/supply-db";

// "Taken on-site via Nestly camera" photo verification.
// The client sends capture time + device geolocation for a photo it just
// uploaded through the in-app camera. The server decides `verified` using the
// listing's pinned location and the photo row's server-side created_at.

export interface PhotoVerificationRow {
  photo_id: string;
  listing_id: string;
  captured_at: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  distance_m: number | null;
  capture_method: "camera" | "file_capture";
  verified: boolean;
  reason: string | null;
}

export const recordPhotoVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        listingId: z.string().uuid(),
        photoId: z.string().uuid(),
        capturedAt: z.string().datetime({ offset: true }),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracy: z.number().min(0).max(100_000).nullable(),
        method: z.enum(["camera", "file_capture"]),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<
      { verified: boolean; reason: string | null; distanceM: number | null } | Unavailable
    > => {
      const { enforceRateLimit } = await import("@/lib/rate-limit");
      await enforceRateLimit(`photo-verify:${context.userId}`, 120, 3600);
      const db = await adminDb();
      const listing = await assertListingOwner(db, data.listingId, context.userId);
      const { data: photo, error: pErr } = await db
        .from("listing_photos")
        .select("id, listing_id, created_at")
        .eq("id", data.photoId)
        .maybeSingle();
      const p = photo as { listing_id: string; created_at: string } | null;
      if (pErr || !p || p.listing_id !== data.listingId) throw new Error("Photo not found.");

      const result = evaluatePhotoVerification({
        listing: { lat: listing.latitude, lng: listing.longitude },
        capture: {
          lat: data.lat,
          lng: data.lng,
          accuracy: data.accuracy,
          capturedAt: data.capturedAt,
        },
        uploadedAt: p.created_at,
      });

      const { error } = await db.from("listing_photo_verifications").upsert(
        {
          photo_id: data.photoId,
          listing_id: data.listingId,
          captured_at: data.capturedAt,
          lat: data.lat,
          lng: data.lng,
          accuracy_m: data.accuracy,
          distance_m: result.distanceM,
          capture_method: data.method,
          verified: result.verified,
          reason: result.reason,
        },
        { onConflict: "photo_id" },
      );
      if (error) {
        if (isMissingRelation(error)) return UNAVAILABLE;
        console.error("[photo-verify] upsert failed:", error.message);
        throw new Error("Could not save the photo check.");
      }
      return result;
    },
  );

export interface VerifiedPhotosSummary {
  photoIds: string[];
  /** Same photos by URL (public Listing objects carry photo URLs, not ids). */
  photoUrls: string[];
  count: number;
  latestCapturedAt: string | null;
}

const EMPTY: VerifiedPhotosSummary = {
  photoIds: [],
  photoUrls: [],
  count: 0,
  latestCapturedAt: null,
};

async function verifiedFor(
  listingId: string,
  coords: { lat: number | null; lng: number | null },
): Promise<VerifiedPhotosSummary | Unavailable> {
  const db = await adminDb();
  const { data, error } = await db
    .from("listing_photo_verifications")
    .select("photo_id, captured_at, lat, lng")
    .eq("listing_id", listingId)
    .eq("verified", true)
    .order("captured_at", { ascending: false })
    .limit(200);
  if (error) {
    if (isMissingRelation(error)) return UNAVAILABLE;
    return EMPTY;
  }
  // Re-check against the CURRENT pin, so moving the pin later voids old badges.
  const rows = (
    (data ?? []) as { photo_id: string; captured_at: string; lat: number; lng: number }[]
  ).filter(
    (r) =>
      typeof coords.lat === "number" &&
      typeof coords.lng === "number" &&
      distanceMeters({ lat: coords.lat, lng: coords.lng }, { lat: r.lat, lng: r.lng }) <=
        VERIFY_RADIUS_M,
  );
  let photoUrls: string[] = [];
  if (rows.length) {
    const { data: photos } = await db
      .from("listing_photos")
      .select("id, url")
      .in(
        "id",
        rows.map((r) => r.photo_id),
      );
    photoUrls = ((photos ?? []) as { url: string }[]).map((p) => p.url);
  }
  return {
    photoIds: rows.map((r) => r.photo_id),
    photoUrls,
    count: rows.length,
    latestCapturedAt: rows[0]?.captured_at ?? null,
  };
}

/** Public: which photos of a PUBLISHED listing were taken on-site via the Nestly camera. */
export const getVerifiedPhotos = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data }): Promise<VerifiedPhotosSummary | Unavailable> => {
    const db = await adminDb();
    const { data: l } = await db
      .from("listings")
      .select("status, latitude, longitude")
      .eq("id", data.listingId)
      .maybeSingle();
    const listing = l as {
      status: string;
      latitude: number | null;
      longitude: number | null;
    } | null;
    if (!listing || listing.status !== "published") return EMPTY;
    return verifiedFor(data.listingId, { lat: listing.latitude, lng: listing.longitude });
  });

/** Owner: every verification attempt for my listing (verified or not, with reasons). */
export const getMyPhotoVerifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ rows: PhotoVerificationRow[] } | Unavailable> => {
    const db = await adminDb();
    await assertListingOwner(db, data.listingId, context.userId);
    const { data: rows, error } = await db
      .from("listing_photo_verifications")
      .select(
        "photo_id, listing_id, captured_at, lat, lng, accuracy_m, distance_m, capture_method, verified, reason",
      )
      .eq("listing_id", data.listingId);
    if (error) {
      if (isMissingRelation(error)) return UNAVAILABLE;
      throw new Error("Could not load photo checks.");
    }
    return { rows: (rows ?? []) as PhotoVerificationRow[] };
  });

/** Server helper for other features: verified photo ids for a listing (empty when unavailable). */
export async function verifiedPhotoIdsForListing(listingId: string): Promise<string[]> {
  const db = await adminDb();
  const { data: l } = await db
    .from("listings")
    .select("latitude, longitude")
    .eq("id", listingId)
    .maybeSingle();
  const listing = l as { latitude: number | null; longitude: number | null } | null;
  if (!listing) return [];
  const r = await verifiedFor(listingId, { lat: listing.latitude, lng: listing.longitude });
  return "photoIds" in r ? r.photoIds : [];
}
