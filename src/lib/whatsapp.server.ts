// Server-only: OUTBOUND WhatsApp notifications via approved message templates.
//
// NOTE (from workstream OWNER): the original version of this file, written by
// the notifications workstream, was accidentally overwritten. This is a
// best-effort reconstruction of the two exports its callers use
// (notify.server.ts → sendWhatsAppTemplate, notifications.functions.ts →
// isWhatsAppConfigured). The owning workstream should review/replace it.
// Inbound listing import lives in src/lib/whatsapp-inbound.server.ts.
//
// Env:
//   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID  Graph API credentials
//   WHATSAPP_NOTIFY_TEMPLATE                  approved template name whose body
//                                             has 3 params: {{1}} title,
//                                             {{2}} detail, {{3}} link
//   WHATSAPP_TEMPLATE_LANG                    template language (default "en")

const GRAPH = "https://graph.facebook.com/v21.0";

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function isWhatsAppConfigured(): boolean {
  return Boolean(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID") && env("WHATSAPP_NOTIFY_TEMPLATE"));
}

export interface WhatsAppTemplateInput {
  to: string;
  kind: string;
  title: string;
  detail: string;
  link: string;
}

/** Sends the notification template. Returns false (never throws) when not configured or on failure. */
export async function sendWhatsAppTemplate(input: WhatsAppTemplateInput): Promise<boolean> {
  const token = env("WHATSAPP_TOKEN");
  const phoneNumberId = env("WHATSAPP_PHONE_NUMBER_ID");
  const template = env("WHATSAPP_NOTIFY_TEMPLATE");
  if (!token || !phoneNumberId || !template) return false;
  const to = input.to.replace(/\D/g, "");
  if (to.length < 8) return false;
  const param = (text: string, max: number) => ({ type: "text", text: text.slice(0, max) || "-" });
  try {
    const res = await fetch(`${GRAPH}/${phoneNumberId}/messages`, {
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
              parameters: [param(input.title, 200), param(input.detail, 500), param(input.link, 500)],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error("[whatsapp] template send failed:", res.status, (await res.text()).slice(0, 300));
      return false;
    }
    return true;
  } catch (err) {
    console.error("[whatsapp] template send error:", (err as Error).message);
    return false;
  }
}
