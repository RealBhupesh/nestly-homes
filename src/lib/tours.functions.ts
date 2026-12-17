import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingColumn } from "@/lib/renter-db";

export type TourMode = "in_person" | "video";

export interface TourSlotRow {
  id: string;
  listing_id: string;
  owner_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  note: string | null;
  created_at: string;
  /** Absent until the renter-tools migration runs (treat as in_person). */
  tour_mode?: TourMode;
}

export interface TourBookingRow {
  id: string;
  slot_id: string | null;
  listing_id: string;
  listing_title: string | null;
  owner_id: string | null;
  seeker_id: string;
  status: "requested" | "confirmed" | "declined" | "cancelled" | "completed";
  party_size: number;
  note: string | null;
  seeker_name: string | null;
  seeker_phone: string | null;
  proposed_at: string | null;
  created_at: string;
  updated_at: string;
  tour_mode?: TourMode;
  /** Jitsi Meet room, generated when a video tour is confirmed. */
  meeting_url?: string | null;
}

const SLOT_COLS = "id, listing_id, owner_id, starts_at, ends_at, capacity, note, created_at";
const SLOT_COLS_EXT = `${SLOT_COLS}, tour_mode`;
const BOOKING_COLS =
  "id, slot_id, listing_id, listing_title, owner_id, seeker_id, status, party_size, note, seeker_name, seeker_phone, proposed_at, created_at, updated_at";
const BOOKING_COLS_EXT = `${BOOKING_COLS}, tour_mode, meeting_url`;

const VIDEO_UNAVAILABLE = "Video tours are being switched on — check back soon.";

/**
 * Run a select with the extended (renter-tools) columns, falling back to the
 * base columns while the migration hasn't been applied.
 */
async function selectWithFallback<T>(
  run: (
    cols: string,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>,
  ext: string,
  base: string,
): Promise<T> {
  let res = await run(ext);
  if (res.error && isMissingColumn(res.error)) res = await run(base);
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

const uuid = z.string().uuid();

/* ---------------- Owner: availability ---------------- */

export const listOwnerSlots = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const data = await selectWithFallback<TourSlotRow[] | null>(
      (cols) =>
        context.supabase
          .from("tour_slots")
          .select(cols)
          .eq("owner_id", context.userId)
          .order("starts_at", { ascending: true }),
      SLOT_COLS_EXT,
      SLOT_COLS,
    );
    return data ?? [];
  });

const createSlotsSchema = z.object({
  listingId: uuid,
  slots: z
    .array(
      z.object({
        startsAt: z.string().datetime({ offset: true }),
        endsAt: z.string().datetime({ offset: true }),
        capacity: z.number().int().min(1).max(20).default(1),
        note: z.string().trim().max(200).optional(),
        mode: z.enum(["in_person", "video"]).default("in_person"),
      }),
    )
    .min(1)
    .max(60),
});

export const createTourSlots = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => createSlotsSchema.parse(input))
  .handler(async ({ data, context }) => {
    const rows = data.slots
      .filter((s) => new Date(s.endsAt) > new Date(s.startsAt))
      .map((s) => ({
        listing_id: data.listingId,
        owner_id: context.userId,
        starts_at: s.startsAt,
        ends_at: s.endsAt,
        capacity: s.capacity,
        note: s.note ?? null,
        tour_mode: s.mode,
      }));
    if (!rows.length) throw new Error("Each slot needs an end time after its start time.");
    // Untyped client: tour_mode isn't in the generated types yet.
    const loose = context.supabase as unknown as import("@supabase/supabase-js").SupabaseClient;
    let res = await loose.from("tour_slots").insert(rows).select(SLOT_COLS_EXT);
    if (res.error && isMissingColumn(res.error)) {
      // Pre-migration schema: in-person slots still work, video ones can't.
      if (rows.some((r) => r.tour_mode === "video")) throw new Error(VIDEO_UNAVAILABLE);
      res = await loose
        .from("tour_slots")
        .insert(rows.map(({ tour_mode: _m, ...r }) => (void _m, r)))
        .select(SLOT_COLS);
    }
    if (res.error) throw new Error(res.error.message);
    return (res.data ?? []) as unknown as TourSlotRow[];
  });

export const deleteTourSlot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { slotId: string }) => ({ slotId: uuid.parse(input.slotId) }))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("tour_slots")
      .delete()
      .eq("id", data.slotId)
      .eq("owner_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/* ---------------- Public: slots for a listing ---------------- */

export const listSlotsForListing = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { listingId: string }) => ({
    listingId: z.string().min(1).max(200).parse(input.listingId),
  }))
  .handler(async ({ data, context }) => {
    if (!uuid.safeParse(data.listingId).success)
      return [] as Array<TourSlotRow & { taken: number }>;
    const slots = await selectWithFallback<TourSlotRow[] | null>(
      (cols) =>
        context.supabase
          .from("tour_slots")
          .select(cols)
          .eq("listing_id", data.listingId)
          .gte("starts_at", new Date().toISOString())
          .order("starts_at", { ascending: true })
          .limit(60),
      SLOT_COLS_EXT,
      SLOT_COLS,
    );
    const ids = (slots ?? []).map((s) => s.id);
    const taken = new Map<string, number>();
    if (ids.length) {
      const { data: books } = await context.supabase
        .from("tour_bookings")
        .select("slot_id, status")
        .in("slot_id", ids)
        .in("status", ["requested", "confirmed"]);
      for (const b of books ?? []) {
        if (b.slot_id) taken.set(b.slot_id, (taken.get(b.slot_id) ?? 0) + 1);
      }
    }
    return (slots ?? []).map((s) => ({ ...s, taken: taken.get(s.id) ?? 0 })) as Array<
      TourSlotRow & { taken: number }
    >;
  });

/* ---------------- Bookings ---------------- */

// `ownerId` and `listingTitle` are accepted for backwards compatibility but
// ignored: the owner and title are derived server-side from the listing/slot.
const bookSchema = z.object({
  listingId: z.string().min(1).max(200),
  listingTitle: z.string().max(300).optional(),
  slotId: uuid.optional(),
  proposedAt: z.string().datetime({ offset: true }).optional(),
  ownerId: uuid.optional(),
  partySize: z.number().int().min(1).max(8).default(1),
  note: z.string().trim().max(600).optional(),
  name: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(24).optional(),
  /** Only used for proposed times; slot bookings inherit the slot's mode. */
  mode: z.enum(["in_person", "video"]).default("in_person"),
});

export const bookTour = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => bookSchema.parse(input))
  .handler(async ({ data, context }) => {
    if (!data.slotId && !data.proposedAt) throw new Error("Pick a time slot or propose a date.");

    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `tour:${context.userId}`,
      10,
      3600,
      "Too many tour requests. Please try again later.",
    );

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const notify = await import("@/lib/notify.server");

    let listingId = data.listingId;
    let slotStartsAt: string | null = null;
    let mode: TourMode = data.mode;
    if (data.slotId) {
      const slot = await selectWithFallback<{
        owner_id: string;
        listing_id: string;
        starts_at: string;
        tour_mode?: TourMode;
      } | null>(
        (cols) =>
          supabaseAdmin.from("tour_slots").select(cols).eq("id", data.slotId!).maybeSingle(),
        "owner_id, listing_id, starts_at, tour_mode",
        "owner_id, listing_id, starts_at",
      );
      if (!slot) throw new Error("That slot is no longer available.");
      if (slot.listing_id !== data.listingId)
        throw new Error("That slot belongs to a different listing.");
      listingId = slot.listing_id;
      slotStartsAt = slot.starts_at;
      mode = slot.tour_mode === "video" ? "video" : "in_person";
    }

    const listing = await notify.getDbListing(listingId);
    if (!listing || listing.status !== "published") {
      throw new Error("Tours can only be booked for live listings.");
    }
    if (listing.owner_id === context.userId)
      throw new Error("You can't book a tour of your own listing.");

    const baseRow = {
      slot_id: data.slotId ?? null,
      listing_id: listing.id,
      listing_title: listing.title,
      owner_id: listing.owner_id,
      seeker_id: context.userId,
      status: "requested",
      proposed_at: data.proposedAt ?? null,
      party_size: data.partySize,
      note: data.note ?? null,
      seeker_name: data.name ?? null,
      seeker_phone: data.phone ?? null,
    };
    const loose = context.supabase as unknown as import("@supabase/supabase-js").SupabaseClient;
    let res = await loose
      .from("tour_bookings")
      .insert({ ...baseRow, ...(mode === "video" ? { tour_mode: "video" } : {}) } as Record<
        string,
        unknown
      >)
      .select(BOOKING_COLS_EXT)
      .single();
    if (res.error && isMissingColumn(res.error)) {
      if (mode === "video") throw new Error(VIDEO_UNAVAILABLE);
      res = await loose.from("tour_bookings").insert(baseRow).select(BOOKING_COLS).single();
    }
    if (res.error) throw new Error(res.error.message);
    const booking = res.data as unknown as TourBookingRow;

    const info = { ...booking, slot_starts_at: slotStartsAt };
    await notify.postBookingMessage({
      listingId: listing.id,
      seekerId: context.userId,
      senderId: context.userId,
      body:
        notify.tourMessageBody("requested", info) +
        (mode === "video" ? "\n🎥 Video tour (link shared once confirmed)." : ""),
    });
    await notify.notifyTourEvent({ event: "requested", booking: info, actorId: context.userId });
    return booking;
  });

// A left embed reads only visible slot times under the same user session,
// keeping bookings for proposed times and slots hidden by RLS in the result.
const BOOKING_SLOT_TIMES =
  "scheduled_slot:tour_slots!tour_bookings_slot_id_fkey(starts_at, ends_at)";
type BookingWithEmbeddedSlot = TourBookingRow & {
  scheduled_slot: Pick<TourSlotRow, "starts_at" | "ends_at"> | null;
};

export const listMyBookings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const data = await selectWithFallback<BookingWithEmbeddedSlot[] | null>(
      (cols) =>
        context.supabase
          .from("tour_bookings")
          .select(cols)
          .order("created_at", { ascending: false })
          .limit(200),
      `${BOOKING_COLS_EXT}, ${BOOKING_SLOT_TIMES}`,
      `${BOOKING_COLS}, ${BOOKING_SLOT_TIMES}`,
    );
    return (data ?? []).map(({ scheduled_slot, ...booking }) => ({
      ...booking,
      slot_starts_at: scheduled_slot?.starts_at ?? null,
      slot_ends_at: scheduled_slot?.ends_at ?? null,
    }));
  });

export type TourBookingWithTime = Awaited<ReturnType<typeof listMyBookings>>[number];

const bookingStatus = z.enum(["requested", "confirmed", "declined", "cancelled", "completed"]);
const statusSchema = z.object({
  bookingId: uuid,
  status: bookingStatus,
  // Older clients may omit this. They still get a guarded server-side write.
  expectedStatus: bookingStatus.optional(),
});

export const setBookingStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => statusSchema.parse(input))
  .handler(async ({ data, context }) => {
    const booking = await selectWithFallback<TourBookingRow | null>(
      (cols) =>
        context.supabase.from("tour_bookings").select(cols).eq("id", data.bookingId).maybeSingle(),
      BOOKING_COLS_EXT,
      BOOKING_COLS,
    );
    if (!booking) throw new Error("Booking not found.");
    const b = booking;
    const isOwner = b.owner_id !== null && b.owner_id === context.userId;
    const isSeeker = b.seeker_id === context.userId;
    if (!isOwner && !isSeeker) throw new Error("Not allowed.");
    if (data.status === "requested") throw new Error("A booking can't be moved back to requested.");
    // Seekers may only cancel; only the owner can confirm/decline/complete.
    if (!isOwner && data.status !== "cancelled") throw new Error("Only the owner can change this.");
    if (b.status === data.status) return { ok: true, meetingUrl: b.meeting_url ?? null } as const;
    if (data.expectedStatus && data.expectedStatus !== b.status)
      return { ok: false, reason: "stale" } as const;

    // Even if the dashboard was current, another participant may update the
    // booking between the read above and this write. Confirm the write happened
    // before producing any notification.
    const { data: updated, error } = await context.supabase
      .from("tour_bookings")
      .update({ status: data.status })
      .eq("id", data.bookingId)
      .eq("status", b.status)
      .eq("updated_at", b.updated_at)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) {
      // Cached older clients assume any successful response changed the booking.
      if (!data.expectedStatus) throw new Error("This tour changed. Refresh before trying again.");
      return { ok: false, reason: "stale" } as const;
    }

    // Video tours get a unique Jitsi Meet room on confirmation.
    let meetingUrl: string | null = b.meeting_url ?? null;
    if (data.status === "confirmed" && b.tour_mode === "video" && !meetingUrl) {
      const { newJitsiRoomUrl } = await import("@/lib/renter-db");
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
      const url = newJitsiRoomUrl();
      const { error: urlErr } = await db
        .from("tour_bookings")
        .update({ meeting_url: url })
        .eq("id", b.id);
      if (urlErr) console.error("[tours] meeting url save failed:", urlErr.message);
      else meetingUrl = url;
    }

    if (data.status === "confirmed" || data.status === "declined" || data.status === "cancelled") {
      const notify = await import("@/lib/notify.server");
      let slotStartsAt: string | null = null;
      if (b.slot_id) {
        const { data: slot } = await context.supabase
          .from("tour_slots")
          .select("starts_at")
          .eq("id", b.slot_id)
          .maybeSingle();
        slotStartsAt = slot?.starts_at ?? null;
      }
      const info = { ...b, status: data.status, slot_starts_at: slotStartsAt };
      await notify.postBookingMessage({
        listingId: b.listing_id,
        seekerId: b.seeker_id,
        senderId: context.userId,
        body:
          notify.tourMessageBody(data.status, info) +
          (data.status === "confirmed" && meetingUrl
            ? `\n🎥 Join the video tour: ${meetingUrl}`
            : ""),
      });
      await notify.notifyTourEvent({ event: data.status, booking: info, actorId: context.userId });
    }
    return { ok: true, meetingUrl } as const;
  });
