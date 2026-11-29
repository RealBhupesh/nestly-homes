import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_KINDS,
  normalizePrefs,
  type NotificationKind,
  type NotificationPrefs,
} from "@/lib/notification-prefs";

// In-app notification feed, preferences and web-push subscriptions.
// Tables come from supabase/migrations/20261128120600_reach.sql; until it is
// applied every fn returns `{ unavailable: true }` instead of failing.

export interface NotificationRow {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  url: string | null;
  read_at: string | null;
  created_at: string;
}

export type Unavailable = { unavailable: true };

const COMING_SOON = "This feature is being switched on — check back soon.";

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

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

async function limitOrThrow(key: string, limit: number, windowSec: number) {
  const { rateLimit } = await import("@/lib/rate-limit");
  const r = await rateLimit(key, limit, windowSec);
  if (!r.ok) throw new Error("Too many requests. Please wait a moment and try again.");
}

/* ------------------------------------------------------------------ */
/* Feed                                                               */
/* ------------------------------------------------------------------ */

export const listMyNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(100).default(30),
        unreadOnly: z.boolean().default(false),
        before: z.string().datetime().optional(),
      })
      .parse(input ?? {}),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ items: NotificationRow[]; unread: number; hasMore: boolean } | Unavailable> => {
      const db = await admin();
      let q = db
        .from("notifications")
        .select("id, kind, title, body, url, read_at, created_at")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(data.limit + 1);
      if (data.unreadOnly) q = q.is("read_at", null);
      if (data.before) q = q.lt("created_at", data.before);
      const [list, count] = await Promise.all([
        q,
        db
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", context.userId)
          .is("read_at", null),
      ]);
      if (list.error) {
        if (isMissingRelation(list.error)) return { unavailable: true };
        throw new Error("Could not load notifications.");
      }
      const rows = (list.data ?? []) as NotificationRow[];
      return {
        items: rows.slice(0, data.limit),
        unread: count.count ?? 0,
        hasMore: rows.length > data.limit,
      };
    },
  );

export const markNotificationsRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .union([
        z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }),
        z.object({ all: z.literal(true) }),
      ])
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ ok: true } | Unavailable> => {
    const db = await admin();
    let q = db
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", context.userId)
      .is("read_at", null);
    if ("ids" in data) q = q.in("id", data.ids);
    const { error } = await q;
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true };
      throw new Error("Could not update notifications.");
    }
    return { ok: true };
  });

/* ------------------------------------------------------------------ */
/* Preferences                                                        */
/* ------------------------------------------------------------------ */

export interface MyPrefsResult {
  prefs: NotificationPrefs;
  /** Masked verified phone, e.g. "+91 •••••• 4321", or null. */
  phone: string | null;
  services: { email: boolean; push: boolean; whatsapp: boolean };
  pushPublicKey: string | null;
  unavailable?: true;
}

function maskPhone(p: string): string {
  const d = p.replace(/\D/g, "");
  if (d.length < 6) return "••••";
  const cc = d.length > 10 ? `+${d.slice(0, d.length - 10)} ` : "";
  return `${cc}•••••• ${d.slice(-4)}`;
}

async function servicesStatus() {
  const [{ isEmailConfigured }, { getVapidConfig }, { isWhatsAppNotifyConfigured }] =
    await Promise.all([
      import("@/lib/email"),
      import("@/lib/push.server"),
      import("@/lib/whatsapp-notify.server"),
    ]);
  const vapid = getVapidConfig();
  return {
    services: { email: isEmailConfigured(), push: !!vapid, whatsapp: isWhatsAppNotifyConfigured() },
    pushPublicKey: vapid?.publicKey ?? null,
  };
}

async function verifiedPhone(userId: string): Promise<string | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const u = data?.user;
    return u?.phone && u.phone_confirmed_at ? u.phone : null;
  } catch {
    return null;
  }
}

export const getMyPrefs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyPrefsResult> => {
    const db = await admin();
    const [row, phone, status] = await Promise.all([
      db.from("notification_prefs").select("*").eq("user_id", context.userId).maybeSingle(),
      verifiedPhone(context.userId),
      servicesStatus(),
    ]);
    const base = { phone: phone ? maskPhone(phone) : null, ...status };
    if (row.error) {
      if (isMissingRelation(row.error))
        return { prefs: normalizePrefs(null), ...base, unavailable: true };
      throw new Error("Could not load your notification settings.");
    }
    return { prefs: normalizePrefs(row.data as Partial<NotificationPrefs> | null), ...base };
  });

const channelOverrides = z
  .object(
    Object.fromEntries(NOTIFICATION_CHANNELS.map((c) => [c, z.boolean().optional()])) as Record<
      (typeof NOTIFICATION_CHANNELS)[number],
      z.ZodOptional<z.ZodBoolean>
    >,
  )
  .strict();

const prefsSchema = z.object({
  email: z.boolean(),
  push: z.boolean(),
  whatsapp: z.boolean(),
  quiet_hours_start: z.number().int().min(0).max(23).nullable(),
  quiet_hours_end: z.number().int().min(0).max(23).nullable(),
  kinds: z.record(z.enum(NOTIFICATION_KINDS), channelOverrides).default({}),
});

export const updateMyPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => prefsSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ prefs: NotificationPrefs }> => {
    await limitOrThrow(`notif-prefs:${context.userId}`, 30, 60);
    const db = await admin();

    const existing = await db
      .from("notification_prefs")
      .select("whatsapp_opt_in_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (existing.error) {
      if (isMissingRelation(existing.error)) throw new Error(COMING_SOON);
      throw new Error("Could not save your notification settings.");
    }

    let optInAt: string | null =
      (existing.data as { whatsapp_opt_in_at?: string | null } | null)?.whatsapp_opt_in_at ?? null;
    if (data.whatsapp) {
      // WhatsApp needs an explicit opt-in and a verified phone number.
      if (!(await verifiedPhone(context.userId))) {
        throw new Error("Verify a phone number on your account before turning on WhatsApp.");
      }
      optInAt = optInAt ?? new Date().toISOString();
    } else {
      optInAt = null;
    }

    if ((data.quiet_hours_start === null) !== (data.quiet_hours_end === null)) {
      throw new Error("Set both a start and an end for quiet hours, or neither.");
    }

    const row = {
      user_id: context.userId,
      email: data.email,
      push: data.push,
      whatsapp: data.whatsapp,
      whatsapp_opt_in_at: optInAt,
      quiet_hours_start: data.quiet_hours_start,
      quiet_hours_end: data.quiet_hours_end,
      kinds: normalizePrefs({ kinds: data.kinds }).kinds,
      updated_at: new Date().toISOString(),
    };
    const { data: saved, error } = await db
      .from("notification_prefs")
      .upsert(row, { onConflict: "user_id" })
      .select("*")
      .single();
    if (error) {
      if (isMissingRelation(error)) throw new Error(COMING_SOON);
      throw new Error("Could not save your notification settings.");
    }
    return { prefs: normalizePrefs(saved as Partial<NotificationPrefs>) };
  });

/* ------------------------------------------------------------------ */
/* Web push subscriptions                                             */
/* ------------------------------------------------------------------ */

const subscriptionSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(1000)
    .refine((u) => u.startsWith("https://"), "Push endpoint must be https"),
  keys: z.object({
    p256dh: z.string().min(16).max(200),
    auth: z.string().min(8).max(100),
  }),
  userAgent: z.string().max(400).optional(),
});

export const savePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => subscriptionSchema.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true } | Unavailable> => {
    await limitOrThrow(`push-sub:${context.userId}`, 20, 600);
    const db = await admin();
    // Endpoint is globally unique: a device that switches accounts moves over.
    const { error } = await db.from("push_subscriptions").upsert(
      {
        user_id: context.userId,
        endpoint: data.endpoint,
        p256dh: data.keys.p256dh,
        auth: data.keys.auth,
        user_agent: data.userAgent ?? null,
      },
      { onConflict: "endpoint" },
    );
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true };
      throw new Error("Could not turn on notifications for this device.");
    }
    return { ok: true };
  });

export const deletePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ endpoint: z.string().url().max(1000) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ ok: true } | Unavailable> => {
    const db = await admin();
    const { error } = await db
      .from("push_subscriptions")
      .delete()
      .eq("user_id", context.userId)
      .eq("endpoint", data.endpoint);
    if (error) {
      if (isMissingRelation(error)) return { unavailable: true };
      throw new Error("Could not turn off notifications for this device.");
    }
    return { ok: true };
  });

/** Sends a test notification to the signed-in user through all their channels. */
export const sendTestNotification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await limitOrThrow(`notif-test:${context.userId}`, 3, 600);
    const { notifyUser } = await import("@/lib/notify.server");
    return notifyUser({
      userId: context.userId,
      kind: "system",
      title: "Test notification",
      body: "Notifications are working. You can change what you get any time.",
      url: "/dashboard/notifications",
    });
  });
