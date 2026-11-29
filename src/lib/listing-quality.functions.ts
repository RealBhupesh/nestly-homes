import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { adminDb, isMissingRelation } from "@/lib/supply-db";

// Inputs for scoreListing() that the owner's browser can't cheaply read
// itself: photo counts, video, on-site photos, units, verified-owner status.
// Missing tables simply contribute zeros.

export interface ListingQualitySignals {
  photos: number;
  hasVideo: boolean;
  verifiedPhotos: number;
  units: number;
}

export interface OwnerQualitySignals {
  ownerVerified: boolean;
  byListing: Record<string, ListingQualitySignals>;
}

export const getOwnerQualitySignals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ listingIds: z.array(z.string().uuid()).max(200) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<OwnerQualitySignals> => {
    const db = await adminDb();
    const { data: owned } = data.listingIds.length
      ? await db
          .from("listings")
          .select("id")
          .eq("owner_id", context.userId)
          .in("id", data.listingIds)
      : { data: [] as { id: string }[] };
    const ids = ((owned ?? []) as { id: string }[]).map((r) => r.id);

    const byListing: Record<string, ListingQualitySignals> = {};
    for (const id of ids)
      byListing[id] = { photos: 0, hasVideo: false, verifiedPhotos: 0, units: 0 };

    const safeRows = async <T>(
      q: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>,
    ) => {
      const { data: rows, error } = await q;
      if (error) {
        if (!isMissingRelation(error))
          console.error("[quality] signal query failed:", error.message);
        return [] as T[];
      }
      return (rows ?? []) as T[];
    };

    const [profile, photos, videos, verified, units] = await Promise.all([
      db.from("profiles").select("is_verified_owner").eq("id", context.userId).maybeSingle(),
      ids.length
        ? safeRows<{ listing_id: string }>(
            db.from("listing_photos").select("listing_id").in("listing_id", ids),
          )
        : [],
      ids.length
        ? safeRows<{ listing_id: string }>(
            db.from("listing_videos").select("listing_id").in("listing_id", ids),
          )
        : [],
      ids.length
        ? safeRows<{ listing_id: string }>(
            db
              .from("listing_photo_verifications")
              .select("listing_id")
              .eq("verified", true)
              .in("listing_id", ids),
          )
        : [],
      ids.length
        ? safeRows<{ listing_id: string }>(
            db.from("listing_units").select("listing_id").in("listing_id", ids),
          )
        : [],
    ]);
    for (const p of photos) if (byListing[p.listing_id]) byListing[p.listing_id].photos++;
    for (const v of videos) if (byListing[v.listing_id]) byListing[v.listing_id].hasVideo = true;
    for (const v of verified) if (byListing[v.listing_id]) byListing[v.listing_id].verifiedPhotos++;
    for (const u of units) if (byListing[u.listing_id]) byListing[u.listing_id].units++;

    return {
      ownerVerified: Boolean(
        (profile.data as { is_verified_owner?: boolean } | null)?.is_verified_owner,
      ),
      byListing,
    };
  });
