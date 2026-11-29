import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { friendlyDbError, isMissingSchema } from "@/lib/renter-db";

// Rent offers inside an inbox conversation.
//
// Flow: the seeker makes an offer → the owner accepts / declines / counters →
// a counter can be accepted / declined / countered by the seeker, and so on.
// Only one offer per conversation is "pending" at a time. Whoever created the
// pending offer can withdraw it; only the other party can respond.
// Every action posts a `system` message (with offer_id) into the thread.
// All writes go through the service role after explicit participant checks;
// the offers table is read-only for end users (RLS: participants only).

export const OFFER_STATUSES = [
  "pending",
  "countered",
  "accepted",
  "declined",
  "withdrawn",
  "expired",
] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** Pending offers expire after this many days without a response. */
export const OFFER_TTL_DAYS = 7;

export interface OfferRow {
  id: string;
  conversation_id: string;
  listing_id: string;
  seeker_id: string;
  owner_id: string;
  rent: number;
  deposit: number | null;
  move_in: string | null;
  duration_months: number | null;
  message: string | null;
  status: OfferStatus;
  parent_offer_id: string | null;
  created_by: string;
  created_at: string;
  responded_at: string | null;
}

const OFFER_COLS =
  "id, conversation_id, listing_id, seeker_id, owner_id, rent, deposit, move_in, duration_months, message, status, parent_offer_id, created_by, created_at, responded_at";

export type ListOffersResult =
  | { unavailable: true }
  | {
      unavailable: false;
      offers: OfferRow[];
      role: "seeker" | "owner";
      listing: { price: number | null; deposit: number | null; title: string | null } | null;
    };

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

interface ConvInfo {
  id: string;
  listing_id: string;
  seeker_id: string;
  owner_id: string | null;
  listing_title: string | null;
}

async function loadConversation(conversationId: string, userId: string) {
  const db = await admin();
  const { data, error } = await db
    .from("conversations")
    .select("id, listing_id, seeker_id, owner_id, listing_title")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error("Could not load the conversation.");
  const conv = data as ConvInfo | null;
  if (!conv) throw new Error("Conversation not found.");
  const role =
    conv.seeker_id === userId ? "seeker" : conv.owner_id === userId ? "owner" : (null as null);
  if (!role) throw new Error("Not allowed.");
  return { conv, role: role as "seeker" | "owner", db };
}

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
function money(n: number | null | undefined) {
  return n == null ? "—" : `₹${inr.format(n)}`;
}
function fmtDate(iso: string | null) {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function offerSummary(
  o: Pick<OfferRow, "rent" | "deposit" | "move_in" | "duration_months">,
) {
  const parts = [`${money(o.rent)}/month`];
  if (o.deposit != null) parts.push(`${money(o.deposit)} deposit`);
  const mi = fmtDate(o.move_in);
  if (mi) parts.push(`move in ${mi}`);
  if (o.duration_months) parts.push(`${o.duration_months} months`);
  return parts.join(" · ");
}

async function postOfferMessage(
  db: SupabaseClient,
  opts: { conversationId: string; senderId: string; offerId: string; body: string },
) {
  const row = {
    conversation_id: opts.conversationId,
    sender_id: opts.senderId,
    body: opts.body.slice(0, 4000),
    kind: "system",
    offer_id: opts.offerId,
  };
  const { error } = await db.from("messages").insert(row);
  if (error) {
    // Older schema without messages.offer_id: still post the text.
    const { offer_id: _drop, ...rest } = row;
    void _drop;
    const { error: e2 } = await db.from("messages").insert(rest);
    if (e2) console.error("[offers] message insert failed:", e2.message);
  }
}

async function notifyOther(
  conv: ConvInfo,
  actorId: string,
  kind: "offer" | "offer_update",
  title: string,
  body: string,
) {
  const other = actorId === conv.seeker_id ? conv.owner_id : conv.seeker_id;
  const { notifyRenterEvent } = await import("@/lib/renter-notify.server");
  await notifyRenterEvent({ userId: other, kind, title, body, path: "/dashboard/inbox" });
}

/** Mark stale pending offers as expired (lazy; runs on read and before writes). */
async function expireStale(db: SupabaseClient, conversationId: string) {
  const cutoff = new Date(Date.now() - OFFER_TTL_DAYS * 86_400_000).toISOString();
  await db
    .from("offers")
    .update({ status: "expired", responded_at: new Date().toISOString() })
    .eq("conversation_id", conversationId)
    .eq("status", "pending")
    .lt("created_at", cutoff);
}

/* ---------------------------------------------------------------- */

export const listOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { conversationId: string }) => ({
    conversationId: z.string().uuid().parse(input.conversationId),
  }))
  .handler(async ({ data, context }): Promise<ListOffersResult> => {
    const { conv, role, db } = await loadConversation(data.conversationId, context.userId);
    const probe = await db.from("offers").select("id").limit(1);
    if (probe.error) {
      if (isMissingSchema(probe.error)) return { unavailable: true };
      throw new Error("Could not load offers.");
    }
    await expireStale(db, conv.id);
    const { data: rows, error } = await db
      .from("offers")
      .select(OFFER_COLS)
      .eq("conversation_id", conv.id)
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) throw friendlyDbError(error, "Could not load offers.");

    let listing: { price: number | null; deposit: number | null; title: string | null } | null =
      null;
    const { getDbListing } = await import("@/lib/notify.server");
    const dbListing = await getDbListing(conv.listing_id);
    if (dbListing) {
      const { data: l } = await db
        .from("listings")
        .select("price_amount, deposit_amount, title")
        .eq("id", dbListing.id)
        .maybeSingle();
      if (l)
        listing = {
          price: (l as { price_amount: number | null }).price_amount ?? null,
          deposit: (l as { deposit_amount: number | null }).deposit_amount ?? null,
          title: (l as { title: string | null }).title ?? null,
        };
    }
    return { unavailable: false, offers: (rows ?? []) as OfferRow[], role, listing };
  });

const termsSchema = z.object({
  rent: z.number().int().min(500).max(10_000_000),
  deposit: z.number().int().min(0).max(100_000_000).nullable().optional(),
  moveIn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  durationMonths: z.number().int().min(1).max(60).nullable().optional(),
  message: z.string().trim().max(1000).optional(),
});

function termsToRow(t: z.infer<typeof termsSchema>) {
  return {
    rent: t.rent,
    deposit: t.deposit ?? null,
    move_in: t.moveIn ?? null,
    duration_months: t.durationMonths ?? null,
    message: t.message?.trim() ? t.message.trim() : null,
  };
}

async function rateLimit(userId: string) {
  const { enforceRateLimit } = await import("@/lib/rate-limit");
  await enforceRateLimit(
    `offer:${userId}`,
    20,
    3600,
    "You're making offers too quickly. Please try again later.",
  );
}

async function currentPending(db: SupabaseClient, conversationId: string) {
  const { data, error } = await db
    .from("offers")
    .select(OFFER_COLS)
    .eq("conversation_id", conversationId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw friendlyDbError(error, "Could not load offers.");
  return data as OfferRow | null;
}

export const makeOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    termsSchema.extend({ conversationId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { conv, role, db } = await loadConversation(data.conversationId, context.userId);
    if (role !== "seeker") throw new Error("Only the renter can make the first offer.");
    if (!conv.owner_id) throw new Error("This listing can't receive offers.");
    await rateLimit(context.userId);
    await expireStale(db, conv.id);
    const pending = await currentPending(db, conv.id);
    if (pending) throw new Error("There's already an open offer in this chat. Withdraw it first.");

    const terms = termsToRow(data);
    if (terms.message) {
      const { assessMessageRisk } = await import("@/lib/scam-rules");
      if (assessMessageRisk(terms.message).block)
        throw new Error("For your safety, please remove payment or off-platform requests.");
    }
    const { data: row, error } = await db
      .from("offers")
      .insert({
        conversation_id: conv.id,
        listing_id: conv.listing_id,
        seeker_id: conv.seeker_id,
        owner_id: conv.owner_id,
        ...terms,
        status: "pending",
        created_by: context.userId,
      })
      .select(OFFER_COLS)
      .single();
    if (error) throw friendlyDbError(error, "Could not send the offer.");
    const offer = row as OfferRow;
    const summary = offerSummary(offer);
    await postOfferMessage(db, {
      conversationId: conv.id,
      senderId: context.userId,
      offerId: offer.id,
      body: `💬 Offer made: ${summary}`,
    });
    await notifyOther(
      conv,
      context.userId,
      "offer",
      `New rent offer${conv.listing_title ? ` for ${conv.listing_title}` : ""}`,
      summary,
    );
    return offer;
  });

const respondSchema = z.object({ offerId: z.string().uuid() });

async function loadOffer(offerId: string, userId: string) {
  const db = await admin();
  const { data, error } = await db
    .from("offers")
    .select(OFFER_COLS)
    .eq("id", offerId)
    .maybeSingle();
  if (error) throw friendlyDbError(error, "Could not load the offer.");
  const offer = data as OfferRow | null;
  if (!offer) throw new Error("Offer not found.");
  if (offer.seeker_id !== userId && offer.owner_id !== userId) throw new Error("Not allowed.");
  await expireStale(db, offer.conversation_id);
  if (offer.status === "pending") {
    const age = Date.now() - new Date(offer.created_at).getTime();
    if (age > OFFER_TTL_DAYS * 86_400_000) throw new Error("This offer has expired.");
  }
  const { conv } = await loadConversation(offer.conversation_id, userId);
  return { db, offer, conv };
}

/** Atomically move a pending offer to `status` (no-op if it changed meanwhile). */
async function transition(db: SupabaseClient, offerId: string, status: OfferStatus) {
  const { data, error } = await db
    .from("offers")
    .update({ status, responded_at: new Date().toISOString() })
    .eq("id", offerId)
    .eq("status", "pending")
    .select(OFFER_COLS)
    .maybeSingle();
  if (error) throw friendlyDbError(error, "Could not update the offer.");
  if (!data) throw new Error("This offer is no longer open.");
  return data as OfferRow;
}

export const acceptOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => respondSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { db, offer, conv } = await loadOffer(data.offerId, context.userId);
    if (offer.created_by === context.userId)
      throw new Error("The other party needs to accept this offer.");
    const updated = await transition(db, offer.id, "accepted");
    const summary = offerSummary(updated);
    await postOfferMessage(db, {
      conversationId: conv.id,
      senderId: context.userId,
      offerId: offer.id,
      body: `✅ Offer accepted: ${summary}. Next step: create a rent agreement.`,
    });
    await notifyOther(conv, context.userId, "offer_update", "Your offer was accepted", summary);
    return updated;
  });

export const declineOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => respondSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { db, offer, conv } = await loadOffer(data.offerId, context.userId);
    if (offer.created_by === context.userId)
      throw new Error("You can withdraw your own offer instead.");
    const updated = await transition(db, offer.id, "declined");
    await postOfferMessage(db, {
      conversationId: conv.id,
      senderId: context.userId,
      offerId: offer.id,
      body: `❌ Offer declined (${offerSummary(updated)}).`,
    });
    await notifyOther(
      conv,
      context.userId,
      "offer_update",
      "Your offer was declined",
      offerSummary(updated),
    );
    return updated;
  });

export const withdrawOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => respondSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { db, offer, conv } = await loadOffer(data.offerId, context.userId);
    if (offer.created_by !== context.userId)
      throw new Error("Only the person who made this offer can withdraw it.");
    const updated = await transition(db, offer.id, "withdrawn");
    await postOfferMessage(db, {
      conversationId: conv.id,
      senderId: context.userId,
      offerId: offer.id,
      body: `↩️ Offer withdrawn (${offerSummary(updated)}).`,
    });
    return updated;
  });

export const counterOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    termsSchema.extend({ offerId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { db, offer, conv } = await loadOffer(data.offerId, context.userId);
    if (offer.created_by === context.userId)
      throw new Error("Wait for a response, or withdraw and make a new offer.");
    await rateLimit(context.userId);
    const terms = termsToRow(data);
    if (terms.message) {
      const { assessMessageRisk } = await import("@/lib/scam-rules");
      if (assessMessageRisk(terms.message).block)
        throw new Error("For your safety, please remove payment or off-platform requests.");
    }
    await transition(db, offer.id, "countered");
    const { data: row, error } = await db
      .from("offers")
      .insert({
        conversation_id: offer.conversation_id,
        listing_id: offer.listing_id,
        seeker_id: offer.seeker_id,
        owner_id: offer.owner_id,
        ...terms,
        status: "pending",
        parent_offer_id: offer.id,
        created_by: context.userId,
      })
      .select(OFFER_COLS)
      .single();
    if (error) {
      // Re-open the parent so the thread isn't left without an open offer.
      await db.from("offers").update({ status: "pending", responded_at: null }).eq("id", offer.id);
      throw friendlyDbError(error, "Could not send the counter-offer.");
    }
    const counter = row as OfferRow;
    const summary = offerSummary(counter);
    await postOfferMessage(db, {
      conversationId: conv.id,
      senderId: context.userId,
      offerId: counter.id,
      body: `🔁 Counter-offer: ${summary}`,
    });
    await notifyOther(conv, context.userId, "offer", "You received a counter-offer", summary);
    return counter;
  });
