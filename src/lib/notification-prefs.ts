// Client-safe notification types + the pure channel-resolution logic used by
// notifyUser() (src/lib/notify.server.ts). No server imports here.

export const NOTIFICATION_KINDS = [
  "message",
  "tour",
  "offer",
  "alert",
  "group",
  "roommate",
  "rent",
  "system",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_CHANNELS = ["email", "push", "whatsapp"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, { label: string; hint: string }> = {
  message: { label: "Messages", hint: "New messages in your inbox" },
  tour: { label: "Tours", hint: "Visit requests, confirmations and changes" },
  offer: { label: "Offers", hint: "Offers and counter-offers on homes" },
  alert: { label: "Saved-search alerts", hint: "New homes matching your saved searches" },
  group: { label: "Group search", hint: "Activity in house-hunting groups you're part of" },
  roommate: { label: "Roommates", hint: "Roommate matches and requests" },
  rent: { label: "Rent", hint: "Rent reminders and payment receipts" },
  system: { label: "Account & safety", hint: "Important account and security notices" },
};

export type KindOverrides = Partial<
  Record<NotificationKind, Partial<Record<NotificationChannel, boolean>>>
>;

export interface NotificationPrefs {
  email: boolean;
  push: boolean;
  whatsapp: boolean;
  whatsapp_opt_in_at: string | null;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  kinds: KindOverrides;
}

export const DEFAULT_PREFS: NotificationPrefs = {
  email: true,
  push: true,
  whatsapp: false,
  whatsapp_opt_in_at: null,
  quiet_hours_start: null,
  quiet_hours_end: null,
  kinds: {},
};

/**
 * WhatsApp is reserved for time-sensitive kinds unless the user explicitly
 * turns a kind on (per-kind override `whatsapp: true`).
 */
export const WHATSAPP_DEFAULT_KINDS: ReadonlySet<NotificationKind> = new Set([
  "message",
  "tour",
  "offer",
  "rent",
]);

export function isNotificationKind(v: unknown): v is NotificationKind {
  return typeof v === "string" && (NOTIFICATION_KINDS as readonly string[]).includes(v);
}

/** Normalise a DB row (or null) into a full prefs object. */
export function normalizePrefs(
  row: Partial<NotificationPrefs> | null | undefined,
): NotificationPrefs {
  if (!row) return { ...DEFAULT_PREFS, kinds: {} };
  const hour = (v: unknown) =>
    typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23 ? v : null;
  const kinds: KindOverrides = {};
  if (row.kinds && typeof row.kinds === "object") {
    for (const [k, v] of Object.entries(row.kinds)) {
      if (!isNotificationKind(k) || !v || typeof v !== "object") continue;
      const o: Partial<Record<NotificationChannel, boolean>> = {};
      for (const ch of NOTIFICATION_CHANNELS) {
        const b = (v as Record<string, unknown>)[ch];
        if (typeof b === "boolean") o[ch] = b;
      }
      if (Object.keys(o).length) kinds[k] = o;
    }
  }
  return {
    email: row.email ?? DEFAULT_PREFS.email,
    push: row.push ?? DEFAULT_PREFS.push,
    whatsapp: row.whatsapp ?? DEFAULT_PREFS.whatsapp,
    whatsapp_opt_in_at: row.whatsapp_opt_in_at ?? null,
    quiet_hours_start: hour(row.quiet_hours_start),
    quiet_hours_end: hour(row.quiet_hours_end),
    kinds,
  };
}

/** Current hour (0-23) in Asia/Kolkata. */
export function istHour(now: Date): number {
  // IST is UTC+5:30 with no DST.
  const mins = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  return Math.floor(mins / 60);
}

/** True when `hour` falls in [start, end) — wraps past midnight (e.g. 22 → 7). */
export function inQuietHours(
  prefs: Pick<NotificationPrefs, "quiet_hours_start" | "quiet_hours_end">,
  hour: number,
): boolean {
  const s = prefs.quiet_hours_start;
  const e = prefs.quiet_hours_end;
  if (s === null || e === null || s === e) return false;
  return s < e ? hour >= s && hour < e : hour >= s || hour < e;
}

/**
 * Which external channels to use for a notification. The in-app feed always
 * gets a row. Global switches are master switches; a per-kind override can
 * only turn a channel off (or, for WhatsApp, opt a non-default kind in).
 * Push and WhatsApp are held back during quiet hours; `system` notices ignore
 * quiet hours.
 */
export function resolveChannels(
  prefs: NotificationPrefs,
  kind: NotificationKind,
  now: Date = new Date(),
): Record<NotificationChannel, boolean> {
  const o = prefs.kinds[kind] ?? {};
  const quiet = kind !== "system" && inQuietHours(prefs, istHour(now));
  const whatsappKindOn = o.whatsapp ?? WHATSAPP_DEFAULT_KINDS.has(kind);
  return {
    email: prefs.email && o.email !== false,
    push: prefs.push && o.push !== false && !quiet,
    whatsapp: prefs.whatsapp && !!prefs.whatsapp_opt_in_at && whatsappKindOn && !quiet,
  };
}

/**
 * Only allow in-app relative links ("/dashboard/inbox"), never protocol-relative
 * or absolute URLs, so a notification can't become an open redirect.
 */
export function safeNotificationUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = url.trim();
  if (!u.startsWith("/") || u.startsWith("//") || u.startsWith("/\\")) return null;
  if (/[\s<>"']/.test(u)) return null;
  return u.slice(0, 500);
}
