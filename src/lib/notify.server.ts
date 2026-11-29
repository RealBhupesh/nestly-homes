// Server-only notification helpers: the notification hub (notifyUser → in-app
// feed + email + web push + WhatsApp, per user preferences), email
// notifications for messages and tour bookings, and "booking" system messages
// posted into the inbox thread.
//
// Everything here uses the service-role client and is best-effort: functions
// catch their own errors and never throw to the caller.

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { absoluteSiteUrl, escapeHtml, renderEmail, sendEmail } from "@/lib/email";
import {
  normalizePrefs,
  resolveChannels,
  safeNotificationUrl,
  type NotificationChannel,
  type NotificationKind,
  type NotificationPrefs,
} from "@/lib/notification-prefs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: string | null | undefined): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/* ------------------------------------------------------------------ */
/* Lookups                                                            */
/* ------------------------------------------------------------------ */

export interface DbListingSummary {
  id: string;
  owner_id: string;
  title: string;
  status: string;
  cover_photo_url: string | null;
  contact_name: string | null;
  contact_phone: string | null;
}

/** Load a real listing by id (service role). Returns null for seed / unknown ids. */
export async function getDbListing(listingId: string): Promise<DbListingSummary | null> {
  if (!isUuid(listingId)) return null;
  const { data, error } = await supabaseAdmin
    .from("listings")
    .select("id, owner_id, title, status, cover_photo_url, contact_name, contact_phone")
    .eq("id", listingId)
    .maybeSingle();
  if (error) {
    console.error("[notify] listing lookup failed:", error.message);
    return null;
  }
  return (data as DbListingSummary | null) ?? null;
}

export async function getDisplayName(userId: string | null | undefined): Promise<string | null> {
  if (!isUuid(userId ?? "")) return null;
  const { data } = await supabaseAdmin
    .from("profiles")
    .select("display_name")
    .eq("id", userId!)
    .maybeSingle();
  return data?.display_name ?? null;
}

async function getUserContact(
  userId: string | null | undefined,
): Promise<{ email: string | null; name: string | null }> {
  if (!userId || !isUuid(userId)) return { email: null, name: null };
  try {
    const [{ data: u }, name] = await Promise.all([
      supabaseAdmin.auth.admin.getUserById(userId),
      getDisplayName(userId),
    ]);
    return { email: u?.user?.email ?? null, name };
  } catch (err) {
    console.error("[notify] user lookup failed:", (err as Error).message);
    return { email: null, name: null };
  }
}

const fmtWhen = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

export function formatTourTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${fmtWhen.format(d)} IST`;
}

/* ------------------------------------------------------------------ */
/* Notification hub                                                   */
/* ------------------------------------------------------------------ */

// New tables aren't in the generated types yet; access them untyped.
const untyped = supabaseAdmin as unknown as SupabaseClient;

function isMissingRelation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const m = err.message ?? "";
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /does not exist/i.test(m) ||
    /Could not find the table/i.test(m)
  );
}

const warnedMissing = new Set<string>();
function warnMissingOnce(table: string) {
  if (warnedMissing.has(table)) return;
  warnedMissing.add(table);
  console.warn(`[notify] table "${table}" not found — apply the reach migration to enable it.`);
}

/** Load a user's notification preferences (defaults when no row / no table). */
export async function getNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  try {
    if (!isUuid(userId)) return normalizePrefs(null);
    const { data, error } = await untyped
      .from("notification_prefs")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      if (isMissingRelation(error)) warnMissingOnce("notification_prefs");
      else console.error("[notify] prefs lookup failed:", error.message);
      return normalizePrefs(null);
    }
    return normalizePrefs(data as Partial<NotificationPrefs> | null);
  } catch (err) {
    console.error("[notify] prefs lookup failed:", (err as Error).message);
    return normalizePrefs(null);
  }
}

async function getAuthContact(
  userId: string,
): Promise<{ email: string | null; phone: string | null }> {
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const u = data?.user;
    return {
      email: u?.email ?? null,
      // Only a phone number the user has verified via OTP.
      phone: u?.phone && u.phone_confirmed_at ? u.phone : null,
    };
  } catch (err) {
    console.error("[notify] auth user lookup failed:", (err as Error).message);
    return { email: null, phone: null };
  }
}

export interface NotifyUserInput {
  userId: string;
  kind: NotificationKind;
  title: string;
  body?: string | null;
  /** In-app relative path, e.g. "/dashboard/inbox". Anything else is dropped. */
  url?: string | null;
  /** Full email HTML (e.g. from renderEmail). Defaults to a simple render of title/body/url. */
  emailHtml?: string;
  emailSubject?: string;
  emailText?: string;
  /** Force channels off for this call (e.g. the caller already emailed). */
  channels?: Partial<Record<NotificationChannel, boolean>>;
}

export interface NotifyUserResult {
  inApp: boolean;
  email: boolean;
  push: boolean;
  whatsapp: boolean;
}

/**
 * Notify one user. Always writes an in-app feed row, then fans out to email,
 * web push and WhatsApp according to the user's preferences (and whichever of
 * those services are configured). Never throws.
 */
export async function notifyUser(input: NotifyUserInput): Promise<NotifyUserResult> {
  const result: NotifyUserResult = { inApp: false, email: false, push: false, whatsapp: false };
  try {
    if (!isUuid(input.userId)) return result;
    const title = input.title.trim().slice(0, 200) || "Nestly";
    const body = input.body?.trim().slice(0, 1000) || null;
    const url = safeNotificationUrl(input.url);

    // 1. In-app feed row (always).
    const { error: insErr } = await untyped
      .from("notifications")
      .insert({ user_id: input.userId, kind: input.kind, title, body, url });
    if (insErr) {
      if (isMissingRelation(insErr)) warnMissingOnce("notifications");
      else console.error("[notify] in-app insert failed:", insErr.message);
    } else {
      result.inApp = true;
    }

    // 2. External channels per preferences.
    const prefs = await getNotificationPrefs(input.userId);
    const want = resolveChannels(prefs, input.kind);
    for (const ch of Object.keys(want) as NotificationChannel[]) {
      if (input.channels?.[ch] === false) want[ch] = false;
    }
    if (!want.email && !want.push && !want.whatsapp) return result;

    const contact =
      want.email || want.whatsapp
        ? await getAuthContact(input.userId)
        : { email: null, phone: null };
    const absUrl = absoluteSiteUrl(url ?? "/dashboard/notifications");
    const tasks: Promise<void>[] = [];

    if (want.email && contact.email) {
      tasks.push(
        sendEmail({
          to: contact.email,
          subject: (input.emailSubject ?? title).slice(0, 150),
          html:
            input.emailHtml ??
            renderEmail({
              heading: title,
              bodyHtml: body
                ? `<p style="margin:0;white-space:pre-wrap">${escapeHtml(body)}</p>`
                : "",
              cta: { label: "Open Nestly", url: absUrl },
              footer:
                "You can change which notifications you get in Dashboard → Notifications on Nestly.",
            }),
          text: input.emailText ?? `${title}${body ? `\n\n${body}` : ""}\n\n${absUrl}`,
        }).then((ok) => {
          result.email = ok;
        }),
      );
    }

    if (want.push) {
      tasks.push(
        import("@/lib/push.server")
          .then(({ sendPushToUser }) =>
            sendPushToUser(input.userId, { title, body, url, tag: input.kind }),
          )
          .then((n) => {
            result.push = n > 0;
          }),
      );
    }

    if (want.whatsapp && contact.phone) {
      tasks.push(
        import("@/lib/whatsapp-notify.server")
          .then(({ sendWhatsAppTemplate }) =>
            sendWhatsAppTemplate({
              to: contact.phone!,
              kind: input.kind,
              title,
              detail: body ?? title,
              link: absUrl,
            }),
          )
          .then((ok) => {
            result.whatsapp = ok;
          }),
      );
    }

    await Promise.allSettled(tasks);
    return result;
  } catch (err) {
    console.error("[notify] notifyUser failed:", (err as Error).message);
    return result;
  }
}

/* ------------------------------------------------------------------ */
/* New message email (throttled per conversation + recipient)         */
/* ------------------------------------------------------------------ */

const MESSAGE_EMAIL_COOLDOWN_MS = 15 * 60_000;
const lastMessageEmail = new Map<string, number>();

function throttled(key: string): boolean {
  const now = Date.now();
  const last = lastMessageEmail.get(key);
  if (last && now - last < MESSAGE_EMAIL_COOLDOWN_MS) return true;
  if (lastMessageEmail.size > 5000) {
    for (const [k, t] of lastMessageEmail)
      if (now - t >= MESSAGE_EMAIL_COOLDOWN_MS) lastMessageEmail.delete(k);
  }
  lastMessageEmail.set(key, now);
  return false;
}

export async function notifyNewMessage(opts: {
  conversationId: string;
  senderId: string;
  body: string;
}): Promise<void> {
  try {
    const { data: conv } = await supabaseAdmin
      .from("conversations")
      .select("id, seeker_id, owner_id, listing_title")
      .eq("id", opts.conversationId)
      .maybeSingle();
    if (!conv) return;
    const recipientId = conv.seeker_id === opts.senderId ? conv.owner_id : conv.seeker_id;
    if (!recipientId || recipientId === opts.senderId || !isUuid(recipientId)) return;
    if (throttled(`${conv.id}:${recipientId}`)) return;

    const [recipient, senderName, prefs] = await Promise.all([
      getUserContact(recipientId),
      getDisplayName(opts.senderId),
      getNotificationPrefs(recipientId),
    ]);

    const who = senderName || "Someone";
    const about = conv.listing_title ? ` about “${conv.listing_title}”` : "";
    const preview = opts.body.length > 400 ? `${opts.body.slice(0, 400)}…` : opts.body;

    // In-app feed + push/WhatsApp via the hub (email is sent below as before).
    await notifyUser({
      userId: recipientId,
      kind: "message",
      title: `New message from ${who}`,
      body: conv.listing_title ? `${conv.listing_title}: ${preview.slice(0, 200)}` : preview,
      url: "/dashboard/inbox",
      channels: { email: false },
    });

    if (!recipient.email || !resolveChannels(prefs, "message").email) return;
    const url = absoluteSiteUrl("/dashboard/inbox");
    await sendEmail({
      to: recipient.email,
      subject:
        `New message from ${who}${conv.listing_title ? ` · ${conv.listing_title}` : ""}`.slice(
          0,
          150,
        ),
      html: renderEmail({
        heading: `${who} sent you a message${about}`,
        bodyHtml: `<blockquote style="margin:0;padding:12px 14px;background:#f3f4f6;border-radius:8px;white-space:pre-wrap">${escapeHtml(preview)}</blockquote>`,
        cta: { label: "Reply on Nestly", url },
      }),
      text: `${who} sent you a message${about}:\n\n${preview}\n\nReply: ${url}`,
    });
  } catch (err) {
    console.error("[notify] new-message email failed:", (err as Error).message);
  }
}

/* ------------------------------------------------------------------ */
/* Booking messages in the inbox thread                               */
/* ------------------------------------------------------------------ */

/**
 * Post a `kind: 'booking'` message into the listing+seeker conversation,
 * creating the conversation if needed. Only for real (DB) listings.
 */
export async function postBookingMessage(opts: {
  listingId: string;
  seekerId: string;
  senderId: string;
  body: string;
}): Promise<void> {
  try {
    const listing = await getDbListing(opts.listingId);
    if (!listing || listing.owner_id === opts.seekerId) return;

    let conversationId: string | null = null;
    const { data: existing } = await supabaseAdmin
      .from("conversations")
      .select("id, owner_id")
      .eq("listing_id", listing.id)
      .eq("seeker_id", opts.seekerId)
      .maybeSingle();
    if (existing) {
      conversationId = existing.id;
      if (existing.owner_id !== listing.owner_id) {
        await supabaseAdmin
          .from("conversations")
          .update({ owner_id: listing.owner_id })
          .eq("id", existing.id);
      }
    } else {
      const ownerName = listing.contact_name?.trim() || (await getDisplayName(listing.owner_id));
      const { data: created, error } = await supabaseAdmin
        .from("conversations")
        .insert({
          listing_id: listing.id,
          seeker_id: opts.seekerId,
          owner_id: listing.owner_id,
          owner_name: ownerName,
          owner_phone: listing.contact_phone,
          listing_title: listing.title,
          listing_photo: listing.cover_photo_url,
        })
        .select("id")
        .single();
      if (error) {
        // Lost a race with a concurrent insert: re-read.
        const { data: again } = await supabaseAdmin
          .from("conversations")
          .select("id")
          .eq("listing_id", listing.id)
          .eq("seeker_id", opts.seekerId)
          .maybeSingle();
        conversationId = again?.id ?? null;
      } else {
        conversationId = created.id;
      }
    }
    if (!conversationId) return;

    const { error: mErr } = await supabaseAdmin.from("messages").insert({
      conversation_id: conversationId,
      sender_id: opts.senderId,
      body: opts.body.slice(0, 4000),
      kind: "booking",
    });
    if (mErr) console.error("[notify] booking message insert failed:", mErr.message);
  } catch (err) {
    console.error("[notify] booking message failed:", (err as Error).message);
  }
}

/* ------------------------------------------------------------------ */
/* Tour booking emails                                                */
/* ------------------------------------------------------------------ */

export type TourEvent = "requested" | "confirmed" | "declined" | "cancelled" | "completed";

export interface TourBookingInfo {
  id: string;
  listing_id: string;
  listing_title: string | null;
  owner_id: string | null;
  seeker_id: string;
  seeker_name: string | null;
  party_size: number;
  note: string | null;
  proposed_at: string | null;
  slot_starts_at?: string | null;
}

export function tourMessageBody(event: TourEvent, b: TourBookingInfo): string {
  const when = formatTourTime(b.slot_starts_at ?? b.proposed_at);
  const at = when ? ` for ${when}` : "";
  switch (event) {
    case "requested": {
      const party = b.party_size > 1 ? ` (${b.party_size} people)` : "";
      const note = b.note ? `\nNote: ${b.note}` : "";
      return `📅 Tour requested${at}${party}.${note}`;
    }
    case "confirmed":
      return `✅ Tour confirmed${at}.`;
    case "declined":
      return `❌ Tour request declined${at}.`;
    case "cancelled":
      return `🚫 Tour cancelled${at}.`;
    case "completed":
      return `🏠 Tour marked as completed.`;
  }
}

/** Email the other party about a tour event. `actorId` is who caused it. */
export async function notifyTourEvent(opts: {
  event: TourEvent;
  booking: TourBookingInfo;
  actorId: string;
}): Promise<void> {
  try {
    const { event, booking } = opts;
    if (event === "completed") return;
    const recipientId = opts.actorId === booking.seeker_id ? booking.owner_id : booking.seeker_id;
    if (!recipientId || recipientId === opts.actorId) return;

    const [recipient, prefs] = await Promise.all([
      getUserContact(recipientId),
      getNotificationPrefs(recipientId),
    ]);
    const actorName =
      opts.actorId === booking.seeker_id
        ? booking.seeker_name || (await getDisplayName(opts.actorId)) || "A renter"
        : (await getDisplayName(opts.actorId)) || "The owner";

    const title = booking.listing_title || "your listing";
    const when = formatTourTime(booking.slot_starts_at ?? booking.proposed_at);
    const whenHtml = when ? `<p><strong>When:</strong> ${escapeHtml(when)}</p>` : "";
    const url = absoluteSiteUrl("/dashboard/tours");

    const subjects: Record<Exclude<TourEvent, "completed">, string> = {
      requested: `New tour request for ${title}`,
      confirmed: `Your tour of ${title} is confirmed`,
      declined: `Your tour request for ${title} was declined`,
      cancelled: `Tour of ${title} was cancelled`,
    };
    const headings: Record<Exclude<TourEvent, "completed">, string> = {
      requested: `${actorName} wants to visit ${title}`,
      confirmed: `${actorName} confirmed your visit to ${title}`,
      declined: `${actorName} couldn't host your visit to ${title}`,
      cancelled: `${actorName} cancelled the visit to ${title}`,
    };
    const extra =
      event === "requested" && booking.note
        ? `<p><strong>Note:</strong> ${escapeHtml(booking.note)}</p>`
        : "";
    const party =
      event === "requested" ? `<p><strong>People:</strong> ${booking.party_size}</p>` : "";

    // In-app feed + push/WhatsApp via the hub (email is sent below as before).
    await notifyUser({
      userId: recipientId,
      kind: "tour",
      title: subjects[event],
      body: `${headings[event]}${when ? ` · ${when}` : ""}`,
      url: "/dashboard/tours",
      channels: { email: false },
    });

    if (!recipient.email || !resolveChannels(prefs, "tour").email) return;

    await sendEmail({
      to: recipient.email,
      subject: subjects[event].slice(0, 150),
      html: renderEmail({
        heading: headings[event],
        bodyHtml: `${whenHtml}${party}${extra}`,
        cta: {
          label: event === "requested" ? "Review the request" : "View your tours",
          url,
        },
      }),
      text: `${headings[event]}${when ? `\nWhen: ${when}` : ""}\n\n${url}`,
    });
  } catch (err) {
    console.error("[notify] tour email failed:", (err as Error).message);
  }
}
