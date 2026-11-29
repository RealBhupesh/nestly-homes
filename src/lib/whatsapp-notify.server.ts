// Server-only OUTBOUND WhatsApp notifications via the WhatsApp Cloud API.
// https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates
// (Inbound listing import lives in src/lib/whatsapp-inbound.server.ts.)
//
// Business-initiated messages MUST use pre-approved templates, so every send is
// a template message. Env:
//   WHATSAPP_TOKEN             permanent system-user access token
//   WHATSAPP_PHONE_NUMBER_ID   sender phone-number id from the WhatsApp Manager
//   WHATSAPP_TEMPLATE_LANG     template language code (default "en")
//   WHATSAPP_TEMPLATE_<KIND>   template name per notification kind (see below)
// Without token/phone id (or without a template for the kind) sends are
// logged no-ops. Never throws.
//
// Every template takes the same three body parameters:
//   {{1}} short title   {{2}} detail line   {{3}} link to open on Nestly

import type { NotificationKind } from "@/lib/notification-prefs";

function env(name: string): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

const GRAPH_VERSION = "v21.0";

/** Env var holding the template name for each kind; falls back to GENERIC. */
export const WHATSAPP_TEMPLATE_ENV: Record<NotificationKind, string> = {
  message: "WHATSAPP_TEMPLATE_NEW_MESSAGE",
  tour: "WHATSAPP_TEMPLATE_TOUR_UPDATE",
  offer: "WHATSAPP_TEMPLATE_OFFER_UPDATE",
  rent: "WHATSAPP_TEMPLATE_RENT_REMINDER",
  alert: "WHATSAPP_TEMPLATE_GENERIC",
  group: "WHATSAPP_TEMPLATE_GENERIC",
  roommate: "WHATSAPP_TEMPLATE_GENERIC",
  system: "WHATSAPP_TEMPLATE_GENERIC",
};

export function isWhatsAppNotifyConfigured(): boolean {
  return Boolean(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID"));
}

export function templateFor(kind: NotificationKind): string | null {
  return env(WHATSAPP_TEMPLATE_ENV[kind]) ?? env("WHATSAPP_TEMPLATE_GENERIC") ?? null;
}

/**
 * WhatsApp rejects template params containing newlines, tabs or more than four
 * consecutive spaces, and caps them at 1024 chars.
 */
export function cleanParam(s: string, max = 300): string {
  const t = s
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  const out = t.length > max ? `${t.slice(0, max - 1)}…` : t;
  return out || "-";
}

/** E.164 digits only (Cloud API expects no "+"). Returns null if implausible. */
export function toWhatsAppNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export async function sendWhatsAppTemplate(opts: {
  to: string;
  kind: NotificationKind;
  title: string;
  detail: string;
  link: string;
}): Promise<boolean> {
  try {
    const token = env("WHATSAPP_TOKEN");
    const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
    const template = templateFor(opts.kind);
    if (!token || !phoneId || !template) {
      console.info(`[whatsapp] not configured for "${opts.kind}"; skipped`);
      return false;
    }
    const to = toWhatsAppNumber(opts.to);
    if (!to) return false;
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: template,
            language: { code: env("WHATSAPP_TEMPLATE_LANG") ?? "en" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: cleanParam(opts.title, 120) },
                  { type: "text", text: cleanParam(opts.detail, 300) },
                  { type: "text", text: cleanParam(opts.link, 500) },
                ],
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      console.error(`[whatsapp] rejected (${res.status}): ${detail}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[whatsapp] send failed:", (err as Error).message);
    return false;
  }
}
