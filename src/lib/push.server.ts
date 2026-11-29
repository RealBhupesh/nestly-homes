// Server-only Web Push delivery (VAPID) via the `web-push` package.
//
// Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:… or https://…).
// Without them every send is a logged no-op. Never throws.
// Subscriptions that the push service reports as gone (404/410) are deleted.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { SupabaseClient } from "@supabase/supabase-js";

function env(name: string): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function getVapidConfig(): VapidConfig | null {
  const publicKey = env("VAPID_PUBLIC_KEY") ?? env("VITE_VAPID_PUBLIC_KEY");
  const privateKey = env("VAPID_PRIVATE_KEY");
  const subject = env("VAPID_SUBJECT");
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export function isPushConfigured(): boolean {
  return getVapidConfig() !== null;
}

export interface PushPayload {
  title: string;
  body?: string | null;
  url?: string | null;
  /** Notifications with the same tag replace each other on the device. */
  tag?: string;
}

interface PushSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const db = supabaseAdmin as unknown as SupabaseClient;

export function isMissingTable(err: { code?: string; message?: string } | null | undefined) {
  if (!err) return false;
  const m = err.message ?? "";
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /does not exist/i.test(m) ||
    /Could not find the table/i.test(m)
  );
}

/** Send a push to every registered device of `userId`. Returns devices reached. */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<number> {
  try {
    const cfg = getVapidConfig();
    if (!cfg) {
      console.info(`[push] not configured (VAPID_*); skipped "${payload.title}"`);
      return 0;
    }
    const { data, error } = await db
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", userId)
      .limit(20);
    if (error) {
      if (!isMissingTable(error))
        console.error("[push] subscription lookup failed:", error.message);
      return 0;
    }
    const subs = (data ?? []) as PushSubRow[];
    if (subs.length === 0) return 0;

    const webpush = (await import("web-push")).default;
    const body = JSON.stringify({
      title: payload.title.slice(0, 120),
      body: (payload.body ?? "").slice(0, 300),
      url: payload.url ?? "/dashboard/notifications",
      tag: payload.tag ?? "nestly",
    });

    let sent = 0;
    const gone: string[] = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            body,
            {
              vapidDetails: cfg,
              TTL: 60 * 60 * 24,
              urgency: "normal",
              timeout: 8000,
            },
          );
          sent += 1;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) gone.push(s.id);
          else console.error(`[push] send failed (${status ?? "?"}):`, (err as Error).message);
        }
      }),
    );
    if (gone.length) {
      const { error: delErr } = await db.from("push_subscriptions").delete().in("id", gone);
      if (delErr) console.error("[push] cleanup failed:", delErr.message);
    }
    return sent;
  } catch (err) {
    console.error("[push] failed:", (err as Error).message);
    return 0;
  }
}
