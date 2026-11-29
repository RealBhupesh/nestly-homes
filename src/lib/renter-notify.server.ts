// Best-effort notifications for renter tools (offers, group invites, roommate
// matches). Uses REACH's `notifyUser` fan-out (in-app + email/push/WhatsApp by
// user prefs). Never throws.

import { notifyUser } from "@/lib/notify.server";
import type { NotificationKind } from "@/lib/notification-prefs";

export type RenterNotifyKind =
  | "offer"
  | "offer_update"
  | "group_invite"
  | "group_join"
  | "roommate_match";

const KIND_MAP: Record<RenterNotifyKind, NotificationKind> = {
  offer: "offer",
  offer_update: "offer",
  group_invite: "group",
  group_join: "group",
  roommate_match: "roommate",
};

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
    await notifyUser({
      userId: opts.userId,
      kind: KIND_MAP[opts.kind],
      title: opts.title,
      body: opts.body,
      url: opts.path,
    });
  } catch (err) {
    console.error("[renter-notify] failed:", (err as Error).message);
  }
}
