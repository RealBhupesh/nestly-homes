// Server-only WhatsApp Cloud API integration: INBOUND listing import (workstream OWNER).
// Outbound notification templates live in src/lib/whatsapp-notify.server.ts.
//
// Env (all required for processing; missing → the webhook is inert):
//   WHATSAPP_VERIFY_TOKEN      GET handshake token you choose in the Meta app
//   WHATSAPP_APP_SECRET        Meta app secret, verifies X-Hub-Signature-256
//   WHATSAPP_TOKEN             (system user) access token for Graph API calls
//   WHATSAPP_PHONE_NUMBER_ID   the business number that receives messages
//
// Flow per inbound message:
//   - audit row in public.whatsapp_inbound (unique wa_message_id → idempotent
//     against Meta retries),
//   - sender matched to a Nestly user with a CONFIRMED phone,
//   - text (or image caption) → DRAFT listing via extractDraft(); images are
//     downloaded and attached to the draft (or to the sender's latest
//     WhatsApp draft from the last 30 minutes),
//   - reply with a link to review. Nothing is ever published automatically.

import type { SupabaseClient } from "@supabase/supabase-js";
import { draftToListingRow } from "@/lib/listing-import";
import { adminDb, isMissingRelation } from "@/lib/supply-db";

const GRAPH = "https://graph.facebook.com/v21.0";
const PHOTO_BUCKET = "listing-photos";
const SIGNED_URL_SECONDS = 60 * 60 * 24 * 365 * 10;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ATTACH_WINDOW_MS = 30 * 60 * 1000;

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function whatsappConfig() {
  return {
    verifyToken: env("WHATSAPP_VERIFY_TOKEN"),
    appSecret: env("WHATSAPP_APP_SECRET"),
    token: env("WHATSAPP_TOKEN"),
    phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID"),
  };
}

export function isWhatsAppInboundConfigured(): boolean {
  const c = whatsappConfig();
  return Boolean(c.verifyToken && c.appSecret && c.token && c.phoneNumberId);
}

async function safeEqual(a: string, b: string): Promise<boolean> {
  const { timingSafeEqual, createHash } = await import("node:crypto");
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export async function verifyHandshakeToken(token: string | null): Promise<boolean> {
  const expected = whatsappConfig().verifyToken;
  if (!expected || !token) return false;
  return safeEqual(token, expected);
}

/** Verify Meta's X-Hub-Signature-256 over the raw request body. */
export async function verifySignature(rawBody: string, header: string | null): Promise<boolean> {
  const secret = whatsappConfig().appSecret;
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const { createHmac } = await import("node:crypto");
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
  return safeEqual(header.trim().toLowerCase(), expected);
}

// ---------------------------------------------------------------------------
// Graph API helpers
// ---------------------------------------------------------------------------

/** Free-form text reply; allowed inside the 24h window opened by the sender's message. */
export async function sendWhatsAppText(to: string, body: string): Promise<boolean> {
  const { token, phoneNumberId } = whatsappConfig();
  if (!token || !phoneNumberId) return false;
  try {
    const res = await fetch(`${GRAPH}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: body.slice(0, 4000), preview_url: true },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error("[whatsapp] send failed:", res.status, (await res.text()).slice(0, 300));
      return false;
    }
    return true;
  } catch (err) {
    console.error("[whatsapp] send error:", (err as Error).message);
    return false;
  }
}

async function downloadMedia(
  mediaId: string,
): Promise<{ bytes: ArrayBuffer; mime: string } | null> {
  const { token } = whatsappConfig();
  if (!token) return null;
  try {
    const meta = await fetch(`${GRAPH}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!meta.ok) return null;
    const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
    if (!info.url || (info.file_size ?? 0) > MAX_IMAGE_BYTES) return null;
    const mime = (info.mime_type ?? "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) return null;
    // Only fetch from Meta's CDN with our token.
    const host = new URL(info.url).hostname;
    if (!/(^|\.)(fbsbx\.com|facebook\.com|whatsapp\.net)$/.test(host)) return null;
    const file = await fetch(info.url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!file.ok) return null;
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE_BYTES) return null;
    return { bytes, mime };
  } catch (err) {
    console.error("[whatsapp] media download error:", (err as Error).message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Matching + persistence
// ---------------------------------------------------------------------------

const digits = (s: string) => s.replace(/\D/g, "");

export async function findUserIdByPhone(db: SupabaseClient, from: string): Promise<string | null> {
  const d = digits(from);
  if (d.length < 8) return null;
  const rpc = await db.rpc("find_user_id_by_phone", { _digits: d });
  if (!rpc.error) return (rpc.data as string | null) ?? null;
  if (!isMissingRelation(rpc.error)) {
    console.error("[whatsapp] phone lookup failed:", rpc.error.message);
    return null;
  }
  // Fallback until the migration is applied: scan auth users (bounded).
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  for (let page = 1; page <= 5; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return null;
    const hit = data.users.find((u) => u.phone && u.phone_confirmed_at && digits(u.phone) === d);
    if (hit) return hit.id;
    if (data.users.length < 1000) break;
  }
  return null;
}

async function attachPhoto(
  db: SupabaseClient,
  userId: string,
  listingId: string,
  mediaId: string,
): Promise<boolean> {
  const media = await downloadMedia(mediaId);
  if (!media) return false;
  const ext = media.mime === "image/png" ? "png" : media.mime === "image/webp" ? "webp" : "jpg";
  const path = `${userId}/${listingId}/wa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const up = await db.storage.from(PHOTO_BUCKET).upload(path, media.bytes, {
    contentType: media.mime,
    cacheControl: "31536000",
    upsert: false,
  });
  if (up.error) {
    console.error("[whatsapp] photo upload failed:", up.error.message);
    return false;
  }
  const signed = await db.storage.from(PHOTO_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  const url = signed.data?.signedUrl;
  if (!url) {
    await db.storage.from(PHOTO_BUCKET).remove([path]);
    return false;
  }
  const { count } = await db
    .from("listing_photos")
    .select("id", { count: "exact", head: true })
    .eq("listing_id", listingId);
  const position = count ?? 0;
  const ins = await db
    .from("listing_photos")
    .insert({ listing_id: listingId, owner_id: userId, storage_path: path, url, position });
  if (ins.error) {
    await db.storage.from(PHOTO_BUCKET).remove([path]);
    return false;
  }
  if (position === 0) {
    await db.from("listings").update({ cover_photo_url: url }).eq("id", listingId);
  }
  return true;
}

async function createDraftFromText(
  db: SupabaseClient,
  userId: string,
  text: string,
  from: string,
): Promise<string | null> {
  const { extractDraft } = await import("@/lib/listing-import.server");
  const { draft } = await extractDraft(text);
  const row = draftToListingRow(
    { ...draft, contact_phone: draft.contact_phone ?? `+${digits(from)}` },
    userId,
  );
  const { data, error } = await db.from("listings").insert(row).select("id").single();
  if (error || !data) {
    console.error("[whatsapp] draft insert failed:", error?.message);
    return null;
  }
  return (data as { id: string }).id;
}

async function recentWhatsAppDraft(db: SupabaseClient, userId: string): Promise<string | null> {
  const since = new Date(Date.now() - ATTACH_WINDOW_MS).toISOString();
  const { data } = await db
    .from("whatsapp_inbound")
    .select("listing_id")
    .eq("matched_user_id", userId)
    .not("listing_id", "is", null)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  const id = (data?.[0] as { listing_id?: string } | undefined)?.listing_id;
  if (!id) return null;
  const { data: l } = await db
    .from("listings")
    .select("id, owner_id, status")
    .eq("id", id)
    .maybeSingle();
  const row = l as { owner_id: string; status: string } | null;
  return row && row.owner_id === userId && row.status === "draft" ? id : null;
}

// ---------------------------------------------------------------------------
// Inbound processing
// ---------------------------------------------------------------------------

interface WaMessage {
  from?: string;
  id?: string;
  type?: string;
  text?: { body?: string };
  image?: { id?: string; caption?: string; mime_type?: string };
}

interface WaPayload {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: { metadata?: { phone_number_id?: string }; messages?: WaMessage[] };
    }>;
  }>;
}

export interface ProcessSummary {
  received: number;
  processed: number;
  skipped: number;
  migrationPending?: boolean;
}

/** WhatsApp opt-out / opt-in keywords (Meta + TRAI compliance). */
const STOP_WORDS = new Set([
  "STOP",
  "STOP ALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
  "OPT OUT",
  "OPTOUT",
]);
const START_WORDS = new Set(["START", "SUBSCRIBE", "UNSTOP", "OPT IN", "OPTIN", "RESUME"]);

export function optKeyword(body: string | null | undefined): "stop" | "start" | null {
  if (!body) return null;
  const t = body
    .trim()
    .toUpperCase()
    .replace(/[^A-Z ]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t || t.length > 20) return null;
  if (STOP_WORDS.has(t)) return "stop";
  if (START_WORDS.has(t)) return "start";
  return null;
}

/** Turn WhatsApp notifications off (stop) or on (start) for a user. */
async function setWhatsAppOptIn(db: SupabaseClient, userId: string, on: boolean) {
  const now = new Date().toISOString();
  const { error } = await db.from("notification_prefs").upsert(
    {
      user_id: userId,
      whatsapp: on,
      whatsapp_opt_in_at: on ? now : null,
      updated_at: now,
    },
    { onConflict: "user_id" },
  );
  if (error && !isMissingRelation(error)) throw new Error(error.message);
}

export async function processInbound(payload: WaPayload): Promise<ProcessSummary> {
  const summary: ProcessSummary = { received: 0, processed: 0, skipped: 0 };
  const { phoneNumberId } = whatsappConfig();
  const { absoluteSiteUrl } = await import("@/lib/email");
  const { rateLimit } = await import("@/lib/rate-limit");
  const db = await adminDb();

  const messages: WaMessage[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      // Ignore events for other numbers on the same WABA.
      if (phoneNumberId && change.value?.metadata?.phone_number_id !== phoneNumberId) continue;
      messages.push(...(change.value?.messages ?? []));
    }
  }
  summary.received = messages.length;

  for (const msg of messages.slice(0, 20)) {
    const from = digits(msg.from ?? "");
    if (!from || !msg.id) {
      summary.skipped++;
      continue;
    }
    const type = msg.type ?? "unknown";
    const body = (type === "text" ? msg.text?.body : msg.image?.caption)?.slice(0, 4000) ?? null;

    // Audit + idempotency.
    const audit = await db
      .from("whatsapp_inbound")
      .insert({
        wa_message_id: msg.id,
        from_phone: from,
        message_type: type,
        body,
        payload: msg as unknown as Record<string, unknown>,
      })
      .select("id")
      .single();
    if (audit.error) {
      if (audit.error.code === "23505") {
        summary.skipped++; // Meta retry of a message we already handled.
        continue;
      }
      if (isMissingRelation(audit.error)) {
        console.warn("[whatsapp] whatsapp_inbound missing — apply migration 20261128120200.");
        summary.migrationPending = true;
        summary.skipped++;
        continue;
      }
      console.error("[whatsapp] audit insert failed:", audit.error.message);
      summary.skipped++;
      continue;
    }
    const auditId = (audit.data as { id: string }).id;
    const mark = (patch: Record<string, unknown>) =>
      db.from("whatsapp_inbound").update(patch).eq("id", auditId);

    try {
      const rl = await rateLimit(`wa:in:${from}`, 30, 3600);
      if (!rl.ok) {
        await mark({ status: "rate_limited" });
        summary.skipped++;
        continue;
      }

      const userId = await findUserIdByPhone(db, from);

      const opt = type === "text" ? optKeyword(body) : null;
      if (opt) {
        if (userId) await setWhatsAppOptIn(db, userId, opt === "start");
        await mark({
          status: opt === "stop" ? "opted_out" : "opted_in",
          matched_user_id: userId,
        });
        await sendWhatsAppText(
          from,
          opt === "stop"
            ? "You're unsubscribed from Nestly WhatsApp updates. Reply START to turn them back on."
            : userId
              ? "WhatsApp updates from Nestly are on again. Reply STOP any time to unsubscribe."
              : `This number isn't linked to a Nestly account yet. Sign up at ${absoluteSiteUrl("/auth")} to get updates.`,
        );
        summary.processed++;
        continue;
      }

      if (!userId) {
        await mark({ status: "unknown_sender" });
        const once = await rateLimit(`wa:unknown-reply:${from}`, 1, 86_400);
        if (once.ok) {
          await sendWhatsAppText(
            from,
            `Hi! This number isn't linked to a Nestly account yet. Sign up and verify this phone number at ${absoluteSiteUrl("/auth")}, then send your listing here again and we'll turn it into a draft for you.`,
          );
        }
        summary.processed++;
        continue;
      }

      if (type === "text" && body && body.trim().length >= 10) {
        const listingId = await createDraftFromText(db, userId, body, from);
        if (!listingId) throw new Error("draft insert failed");
        await mark({ status: "draft_created", matched_user_id: userId, listing_id: listingId });
        await sendWhatsAppText(
          from,
          `✅ Draft created on Nestly. It's NOT live yet — review the details, add photos and publish here:\n${absoluteSiteUrl(`/dashboard/${listingId}/edit`)}\n\nTip: send photos in the next 30 minutes and we'll attach them to this draft.`,
        );
      } else if (type === "image" && msg.image?.id) {
        let listingId: string | null = null;
        let created = false;
        if (body && body.trim().length >= 10) {
          listingId = await createDraftFromText(db, userId, body, from);
          created = Boolean(listingId);
        } else {
          listingId = await recentWhatsAppDraft(db, userId);
          if (!listingId) {
            listingId = await createDraftFromText(db, userId, "Photos sent via WhatsApp", from);
            created = Boolean(listingId);
          }
        }
        if (!listingId) throw new Error("no draft for photo");
        const ok = await attachPhoto(db, userId, listingId, msg.image.id);
        await mark({
          status: created ? "draft_created" : ok ? "photo_attached" : "error",
          matched_user_id: userId,
          listing_id: listingId,
          error: ok ? null : "photo download/upload failed",
        });
        if (created) {
          await sendWhatsAppText(
            from,
            `📸 Draft created with your photo. Add the details and publish when ready:\n${absoluteSiteUrl(`/dashboard/${listingId}/edit`)}`,
          );
        }
      } else {
        await mark({ status: "ignored", matched_user_id: userId });
        await sendWhatsAppText(
          from,
          "Send your listing as a text message (rent, deposit, BHK, area, locality…). Photos are welcome too.",
        );
      }
      summary.processed++;
    } catch (err) {
      console.error("[whatsapp] processing error:", (err as Error).message);
      await mark({ status: "error", error: String((err as Error).message).slice(0, 300) });
      summary.skipped++;
    }
  }
  return summary;
}
