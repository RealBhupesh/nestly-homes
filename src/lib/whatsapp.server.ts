// Server-only: OUTBOUND WhatsApp notifications (workstream REACH).
// Canonical implementation: src/lib/whatsapp-notify.server.ts (per-kind
// templates via WHATSAPP_TEMPLATE_* env). This path re-exports it for
// compatibility. Inbound listing import lives in src/lib/whatsapp-inbound.server.ts.
export {
  sendWhatsAppTemplate,
  isWhatsAppNotifyConfigured as isWhatsAppConfigured,
  isWhatsAppNotifyConfigured,
  templateFor,
  cleanParam,
  toWhatsAppNumber,
  WHATSAPP_TEMPLATE_ENV,
} from "./whatsapp-notify.server";
