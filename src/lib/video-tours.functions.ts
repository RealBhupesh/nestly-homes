import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  adminDb,
  assertListingOwner,
  isMissingRelation,
  UNAVAILABLE,
  type Unavailable,
} from "@/lib/supply-db";

// Video walkthroughs (public.listing_videos + private bucket `listing-videos`,
// readable for published listings / the owner). The browser uploads directly
// to storage under {uid}/{listingId}/…, then registers the file here.

export const VIDEO_BUCKET = "listing-videos";
export const VIDEO_MAX_SECONDS = 60;
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const VIDEO_MIME_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
const SIGNED_SECONDS = 60 * 60;

export interface ListingVideo {
  listingId: string;
  url: string;
  posterUrl: string | null;
  durationS: number;
  createdAt: string;
}

interface VideoRow {
  listing_id: string;
  path: string;
  poster_path: string | null;
  duration_s: number;
  created_at: string;
}

async function sign(
  db: Awaited<ReturnType<typeof adminDb>>,
  row: VideoRow,
): Promise<ListingVideo | null> {
  const paths = [row.path, ...(row.poster_path ? [row.poster_path] : [])];
  const { data, error } = await db.storage
    .from(VIDEO_BUCKET)
    .createSignedUrls(paths, SIGNED_SECONDS);
  if (error || !data?.[0]?.signedUrl) return null;
  return {
    listingId: row.listing_id,
    url: data[0].signedUrl,
    posterUrl: row.poster_path ? (data[1]?.signedUrl ?? null) : null,
    durationS: Number(row.duration_s),
    createdAt: row.created_at,
  };
}

async function loadRow(
  db: Awaited<ReturnType<typeof adminDb>>,
  listingId: string,
): Promise<VideoRow | null | Unavailable> {
  const { data, error } = await db
    .from("listing_videos")
    .select("listing_id, path, poster_path, duration_s, created_at")
    .eq("listing_id", listingId)
    .maybeSingle();
  if (error) {
    if (isMissingRelation(error)) return UNAVAILABLE;
    throw new Error("Could not load the video.");
  }
  return (data as VideoRow | null) ?? null;
}

/** Public: the video tour of a PUBLISHED listing (short-lived signed URLs), or null. */
export const getListingVideo = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data }): Promise<ListingVideo | null | Unavailable> => {
    const db = await adminDb();
    const { data: l } = await db
      .from("listings")
      .select("status")
      .eq("id", data.listingId)
      .maybeSingle();
    if (!l || (l as { status: string }).status !== "published") return null;
    const row = await loadRow(db, data.listingId).catch(() => null);
    if (!row || "unavailable" in row) return row;
    return sign(db, row);
  });

/** Owner: my listing's video (any status). */
export const getMyListingVideo = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ListingVideo | null | Unavailable> => {
    const db = await adminDb();
    await assertListingOwner(db, data.listingId, context.userId);
    const row = await loadRow(db, data.listingId);
    if (!row || "unavailable" in row) return row;
    return sign(db, row);
  });

export const saveListingVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        listingId: z.string().uuid(),
        path: z.string().min(10).max(300),
        posterPath: z.string().min(10).max(300).nullable(),
        durationS: z
          .number()
          .positive()
          .max(VIDEO_MAX_SECONDS + 1),
        sizeBytes: z.number().int().positive().max(VIDEO_MAX_BYTES),
        mimeType: z.enum(VIDEO_MIME_TYPES),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<ListingVideo | Unavailable> => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(`video:save:${context.userId}`, 20, 3600);
    const db = await adminDb();
    await assertListingOwner(db, data.listingId, context.userId);
    const prefix = `${context.userId}/${data.listingId}/`;
    const safe = (p: string) => p.startsWith(prefix) && !p.includes("..");
    if (!safe(data.path) || (data.posterPath && !safe(data.posterPath))) {
      throw new Error("Invalid upload path.");
    }
    // Make sure the object really exists and respects the size cap.
    const fileName = data.path.slice(prefix.length);
    const listed = await db.storage
      .from(VIDEO_BUCKET)
      .list(prefix.slice(0, -1), { search: fileName });
    const obj = listed.data?.find((o) => o.name === fileName);
    if (!obj) throw new Error("Upload not found — please try again.");
    const size = Number((obj.metadata as { size?: number } | null)?.size ?? 0);
    if (size > VIDEO_MAX_BYTES) {
      await db.storage.from(VIDEO_BUCKET).remove([data.path]);
      throw new Error("Video is larger than 50 MB.");
    }

    const previous = await loadRow(db, data.listingId);
    if (previous && "unavailable" in previous) return UNAVAILABLE;

    const { error } = await db.from("listing_videos").upsert(
      {
        listing_id: data.listingId,
        owner_id: context.userId,
        path: data.path,
        poster_path: data.posterPath,
        duration_s: Math.round(data.durationS * 10) / 10,
        size_bytes: size || data.sizeBytes,
        mime_type: data.mimeType,
        created_at: new Date().toISOString(),
      },
      { onConflict: "listing_id" },
    );
    if (error) {
      if (isMissingRelation(error)) return UNAVAILABLE;
      console.error("[video] save failed:", error.message);
      throw new Error("Could not save the video.");
    }
    if (previous) {
      const stale = [previous.path, previous.poster_path].filter(
        (p): p is string => !!p && p !== data.path && p !== data.posterPath,
      );
      if (stale.length) await db.storage.from(VIDEO_BUCKET).remove(stale);
    }
    const row = await loadRow(db, data.listingId);
    const signed = row && !("unavailable" in row) ? await sign(db, row) : null;
    if (!signed) throw new Error("Saved, but couldn't load the video preview.");
    return signed;
  });

export const deleteListingVideo = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true } | Unavailable> => {
    const db = await adminDb();
    await assertListingOwner(db, data.listingId, context.userId);
    const row = await loadRow(db, data.listingId);
    if (row && "unavailable" in row) return UNAVAILABLE;
    if (!row) return { ok: true };
    const { error } = await db.from("listing_videos").delete().eq("listing_id", data.listingId);
    if (error) throw new Error("Could not remove the video.");
    await db.storage
      .from(VIDEO_BUCKET)
      .remove([row.path, ...(row.poster_path ? [row.poster_path] : [])]);
    return { ok: true };
  });
