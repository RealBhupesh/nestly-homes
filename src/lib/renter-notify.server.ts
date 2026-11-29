// Best-effort notifications for renter tools (offers, group invites, roommate
// matches). Prefers REACH's `notifyUser` fan-out (email/push/WhatsApp by user
// prefs) when notify.server.ts exports it; otherwise falls back to a plain
// email via src/lib/email.ts. Never throws.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { absoluteSiteUrl, escapeHtml, renderEmail, sendEmail } from "@/lib/email";

export type RenterNotifyKind =
  | "offer"
  | "offer_update"
  | "group_invite"
  | "group_join"
  | "roommate_match";

type NotifyUserFn = (opts: {
  userId: string;
  kind: string;
  title: string;
  body: string;
  url: string;
}) => Promise<unknown>;

export async function notifyRenterEvent(opts: {
  userId: string | null | undefined;
  kind: RenterNotifyKind;
  title: string;
  body: string;
  /** Site-relative path, e.g. "/dashboard/inbox". */
  path: string;
}): Promise<void> {
  try {
    if (!opts.userId) return;
    const mod = (await import("@/lib/notify.server")) as unknown as Record<string, unknown>;
    const notifyUser = mod.notifyUser as NotifyUserFn | undefined;
    if (typeof notifyUser === "function") {
      await notifyUser({
        userId: opts.userId,
        kind: opts.kind,
        title: opts.title,
        body: opts.body,
        url: absoluteSiteUrl(opts.path),
      });
      return;
    }
    const { data } = await supabaseAdmin.auth.admin.getUserById(opts.userId);
    const email = data?.user?.email;
    if (!email) return;
    const url = absoluteSiteUrl(opts.path);
    await sendEmail({
      to: email,
      subject: opts.title.slice(0, 150),
      html: renderEmail({
        heading: opts.title,
        bodyHtml: `<p style="white-space:pre-wrap">${escapeHtml(opts.body)}</p>`,
        cta: { label: "Open Nestly", url },
      }),
      text: `${opts.title}\n\n${opts.body}\n\n${url}`,
    });
  } catch (err) {
    console.error("[renter-notify] failed:", (err as Error).message);
  }
}
