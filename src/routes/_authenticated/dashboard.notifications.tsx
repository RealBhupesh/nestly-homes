import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, CheckCheck, Loader2, Mail, MessageCircle, Moon, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Switch } from "@/components/ui/switch";
import { PushToggle } from "@/components/nestly/PushToggle";
import { NOTIFICATION_KIND_ICON, timeAgo } from "@/components/nestly/NotificationBell";
import {
  getMyPrefs,
  listMyNotifications,
  markNotificationsRead,
  sendTestNotification,
  updateMyPrefs,
  type MyPrefsResult,
  type NotificationRow,
} from "@/lib/notifications.functions";
import {
  NOTIFICATION_KINDS,
  NOTIFICATION_KIND_LABEL,
  WHATSAPP_DEFAULT_KINDS,
  type NotificationChannel,
  type NotificationKind,
  type NotificationPrefs,
} from "@/lib/notification-prefs";
import { pageHead } from "@/lib/site";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/dashboard/notifications")({
  head: () =>
    pageHead({
      title: "Notifications",
      description: "Your Nestly notifications and how you'd like to receive them.",
      path: "/dashboard/notifications",
    }),
  component: NotificationsPage,
});

const PAGE = 30;

function NotificationsPage() {
  return (
    <div className="space-y-10 sm:space-y-12">
      <div className="border-b border-border/70 pb-6 sm:pb-8">
        <p className="text-[11px] tracking-wide text-ink/50">Stay in the loop</p>
        <h1 className="mt-2 text-2xl font-medium tracking-tight text-ink sm:text-4xl">
          Notifications
        </h1>
        <p className="mt-2 max-w-lg text-[13px] text-ink/55">
          Everything that needs your attention, and where you'd like to hear about it.
        </p>
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Feed />
        <Preferences />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Feed                                                               */
/* ------------------------------------------------------------------ */

function Feed() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<NotificationRow[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listMyNotifications({ data: { limit: PAGE } });
      if ("unavailable" in res) {
        setUnavailable(true);
        setItems([]);
        return;
      }
      setItems(res.items);
      setUnread(res.unread);
      setHasMore(res.hasMore);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`notif-page-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        () => void load(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id, load]);

  async function more() {
    if (!items?.length) return;
    setLoadingMore(true);
    try {
      const res = await listMyNotifications({
        data: { limit: PAGE, before: items[items.length - 1].created_at },
      });
      if (!("unavailable" in res)) {
        setItems([...items, ...res.items]);
        setHasMore(res.hasMore);
      }
    } catch {
      toast.error("Couldn't load more notifications");
    } finally {
      setLoadingMore(false);
    }
  }

  async function markAll() {
    if (!items) return;
    const now = new Date().toISOString();
    setItems(items.map((n) => ({ ...n, read_at: n.read_at ?? now })));
    setUnread(0);
    try {
      await markNotificationsRead({ data: { all: true } });
    } catch {
      toast.error("Couldn't mark notifications as read");
      void load();
    }
  }

  function open(n: NotificationRow) {
    if (!n.read_at) {
      setItems(
        (xs) =>
          xs?.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)) ?? null,
      );
      setUnread((u) => Math.max(0, u - 1));
      markNotificationsRead({ data: { ids: [n.id] } }).catch(() => {});
    }
    if (n.url) navigate({ to: n.url });
  }

  return (
    <section aria-labelledby="feed-heading">
      <div className="mb-4 flex items-center justify-between">
        <h2 id="feed-heading" className="text-[15px] font-medium text-ink">
          Recent{unread > 0 ? ` · ${unread} unread` : ""}
        </h2>
        {unread > 0 && (
          <button
            onClick={markAll}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-[12px] text-ink/70 hover:border-ink hover:text-ink"
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark all read
          </button>
        )}
      </div>

      {items === null && !error && (
        <p className="py-10 text-center text-sm text-ink/40">Loading…</p>
      )}
      {error && items === null && (
        <div className="rounded-2xl border border-border/70 bg-card px-6 py-10 text-center text-sm text-ink/60">
          Couldn't load notifications.{" "}
          <button onClick={() => void load()} className="underline hover:text-ink">
            Try again
          </button>
        </div>
      )}
      {unavailable && (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <Bell className="mx-auto h-5 w-5 text-ink/35" />
          <p className="mt-3 text-sm text-ink/65">
            Notifications are being switched on — check back soon.
          </p>
        </div>
      )}
      {items && !unavailable && items.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-muted text-ink/60">
            <Bell className="h-4 w-4" />
          </div>
          <p className="mt-4 text-base text-ink">You're all caught up.</p>
          <p className="mt-1 text-sm text-ink/55">
            Messages, tour updates and saved-search alerts will show up here.
          </p>
        </div>
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/70 bg-card">
          {items.map((n) => {
            const Icon = NOTIFICATION_KIND_ICON[n.kind] ?? Bell;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => open(n)}
                  className={cn(
                    "flex w-full gap-3 px-4 py-4 text-left transition hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
                    !n.read_at && "bg-coral/[0.04]",
                  )}
                >
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-ink/65">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start gap-2">
                      <span
                        className={cn("flex-1 text-[14px] text-ink", !n.read_at && "font-medium")}
                      >
                        {n.title}
                      </span>
                      <span className="shrink-0 text-[11px] text-ink/40">
                        {timeAgo(n.created_at)}
                      </span>
                    </span>
                    {n.body && <span className="mt-1 block text-[13px] text-ink/60">{n.body}</span>}
                    <span className="mt-1.5 block text-[11px] uppercase tracking-wider text-ink/35">
                      {NOTIFICATION_KIND_LABEL[n.kind]?.label ?? n.kind}
                      {!n.read_at && <span className="ml-2 text-coral">● New</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && (
        <div className="mt-4 text-center">
          <button
            onClick={() => void more()}
            disabled={loadingMore}
            className="inline-flex items-center gap-2 rounded-full border border-border/70 px-4 py-2 text-[13px] text-ink/70 hover:border-ink hover:text-ink disabled:opacity-50"
          >
            {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Load older
          </button>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Preferences                                                        */
/* ------------------------------------------------------------------ */

const HOURS = Array.from({ length: 24 }, (_, h) => h);
function hourLabel(h: number) {
  const ampm = h < 12 ? "am" : "pm";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:00 ${ampm}`;
}

function Preferences() {
  const [data, setData] = useState<MyPrefsResult | null>(null);
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    getMyPrefs()
      .then((r) => {
        setData(r);
        setPrefs(r.prefs);
      })
      .catch(() => setError(true));
  }, []);

  function patch(p: Partial<NotificationPrefs>) {
    setPrefs((cur) => (cur ? { ...cur, ...p } : cur));
    setDirty(true);
  }

  function kindChannel(kind: NotificationKind, ch: NotificationChannel): boolean {
    const o = prefs?.kinds[kind]?.[ch];
    if (ch === "whatsapp") return o ?? WHATSAPP_DEFAULT_KINDS.has(kind);
    return o !== false;
  }

  function setKindChannel(kind: NotificationKind, ch: NotificationChannel, on: boolean) {
    if (!prefs) return;
    const cur = { ...(prefs.kinds[kind] ?? {}) };
    const isDefault = ch === "whatsapp" ? on === WHATSAPP_DEFAULT_KINDS.has(kind) : on;
    if (isDefault) delete cur[ch];
    else cur[ch] = on;
    const kinds = { ...prefs.kinds };
    if (Object.keys(cur).length) kinds[kind] = cur;
    else delete kinds[kind];
    patch({ kinds });
  }

  async function save() {
    if (!prefs) return;
    setSaving(true);
    try {
      const res = await updateMyPrefs({
        data: {
          email: prefs.email,
          push: prefs.push,
          whatsapp: prefs.whatsapp,
          quiet_hours_start: prefs.quiet_hours_start,
          quiet_hours_end: prefs.quiet_hours_end,
          kinds: prefs.kinds,
        },
      });
      setPrefs(res.prefs);
      setDirty(false);
      toast.success("Notification settings saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save settings");
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    try {
      const r = await sendTestNotification();
      const via = [r.email && "email", r.push && "push", r.whatsapp && "WhatsApp"].filter(Boolean);
      if (!r.inApp && via.length === 0) toast.error("Notifications aren't switched on yet.");
      else
        toast.success(
          via.length ? `Test sent (in-app + ${via.join(", ")})` : "Test sent to your in-app feed",
        );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send a test");
    } finally {
      setTesting(false);
    }
  }

  if (error) {
    return (
      <section className="rounded-2xl border border-border/70 bg-card p-6 text-sm text-ink/60">
        Couldn't load your notification settings. Refresh to try again.
      </section>
    );
  }
  if (!data || !prefs) {
    return (
      <section className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-ink/40">
        Loading settings…
      </section>
    );
  }

  const unavailable = !!data.unavailable;
  const channels: {
    key: NotificationChannel;
    label: string;
    icon: typeof Mail;
    hint: string;
    disabled?: boolean;
  }[] = [
    {
      key: "email",
      label: "Email",
      icon: Mail,
      hint: data.services.email
        ? "Sent to the email on your account."
        : "Email delivery isn't set up on Nestly yet.",
    },
    {
      key: "push",
      label: "Push",
      icon: Bell,
      hint: data.services.push
        ? "On devices where you've turned push on below."
        : "Push isn't set up on Nestly yet.",
    },
    {
      key: "whatsapp",
      label: "WhatsApp",
      icon: MessageCircle,
      hint: !data.services.whatsapp
        ? "WhatsApp alerts aren't set up on Nestly yet."
        : data.phone
          ? `To ${data.phone}. Only important updates; turn off any time.`
          : "Verify a phone number on your account to use WhatsApp.",
      disabled: !data.services.whatsapp || (!data.phone && !prefs.whatsapp),
    },
  ];

  return (
    <section aria-labelledby="prefs-heading" className="space-y-6">
      <h2 id="prefs-heading" className="text-[15px] font-medium text-ink">
        How to reach you
      </h2>

      {unavailable && (
        <p className="rounded-xl bg-muted/70 px-4 py-3 text-[12px] text-ink/60">
          Notification settings are being switched on — check back soon. Until then you'll keep
          getting emails for messages and tours.
        </p>
      )}

      <PushToggle publicKey={data.pushPublicKey} />

      <fieldset disabled={unavailable} className="space-y-2 disabled:opacity-60">
        <legend className="mb-2 text-[12px] font-medium uppercase tracking-wider text-ink/45">
          Channels
        </legend>
        {channels.map((c) => (
          <div
            key={c.key}
            className="flex items-start justify-between gap-4 rounded-2xl border border-border/70 bg-card px-4 py-3.5"
          >
            <div className="flex min-w-0 gap-3">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-ink/65">
                <c.icon className="h-4 w-4" />
              </span>
              <div>
                <label htmlFor={`ch-${c.key}`} className="text-[14px] font-medium text-ink">
                  {c.label}
                </label>
                <p className="mt-0.5 text-[12px] text-ink/55">{c.hint}</p>
              </div>
            </div>
            <Switch
              id={`ch-${c.key}`}
              className="mt-1"
              checked={prefs[c.key]}
              disabled={c.disabled}
              onCheckedChange={(v) => patch({ [c.key]: v } as Partial<NotificationPrefs>)}
            />
          </div>
        ))}
        {prefs.whatsapp && !prefs.whatsapp_opt_in_at && (
          <p className="px-1 text-[11px] text-ink/50">
            By saving, you agree to receive WhatsApp messages from Nestly about your activity. Reply
            STOP or switch this off to opt out.
          </p>
        )}
      </fieldset>

      <fieldset disabled={unavailable} className="disabled:opacity-60">
        <legend className="mb-2 text-[12px] font-medium uppercase tracking-wider text-ink/45">
          What to send
        </legend>
        <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border/70 text-[11px] uppercase tracking-wider text-ink/45">
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Type
                </th>
                <th scope="col" className="px-2 py-2.5 text-center font-medium">
                  Email
                </th>
                <th scope="col" className="px-2 py-2.5 text-center font-medium">
                  Push
                </th>
                <th scope="col" className="px-2 py-2.5 pr-4 text-center font-medium">
                  WhatsApp
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {NOTIFICATION_KINDS.map((k) => (
                <tr key={k}>
                  <th scope="row" className="px-4 py-2.5 font-normal">
                    <span className="block text-ink">{NOTIFICATION_KIND_LABEL[k].label}</span>
                    <span className="block text-[11px] text-ink/45">
                      {NOTIFICATION_KIND_LABEL[k].hint}
                    </span>
                  </th>
                  {(["email", "push", "whatsapp"] as const).map((ch) => (
                    <td
                      key={ch}
                      className={cn("px-2 py-2.5 text-center", ch === "whatsapp" && "pr-4")}
                    >
                      <input
                        type="checkbox"
                        aria-label={`${NOTIFICATION_KIND_LABEL[k].label} by ${ch}`}
                        className="h-4 w-4 accent-[var(--coral)] disabled:opacity-40"
                        checked={kindChannel(k, ch)}
                        disabled={!prefs[ch]}
                        onChange={(e) => setKindChannel(k, ch, e.target.checked)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 px-1 text-[11px] text-ink/45">
          Everything always appears in your in-app feed.
        </p>
      </fieldset>

      <fieldset disabled={unavailable} className="disabled:opacity-60">
        <legend className="mb-2 flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wider text-ink/45">
          <Moon className="h-3.5 w-3.5" /> Quiet hours (IST)
        </legend>
        <div className="rounded-2xl border border-border/70 bg-card px-4 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="quiet-on" className="text-[14px] text-ink">
              Pause push & WhatsApp overnight
            </label>
            <Switch
              id="quiet-on"
              checked={prefs.quiet_hours_start !== null}
              onCheckedChange={(v) =>
                patch(
                  v
                    ? { quiet_hours_start: 22, quiet_hours_end: 8 }
                    : { quiet_hours_start: null, quiet_hours_end: null },
                )
              }
            />
          </div>
          {prefs.quiet_hours_start !== null && prefs.quiet_hours_end !== null && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-ink/70">
              <label htmlFor="quiet-start">From</label>
              <select
                id="quiet-start"
                value={prefs.quiet_hours_start}
                onChange={(e) => patch({ quiet_hours_start: Number(e.target.value) })}
                className="rounded-lg border border-border bg-background px-2 py-1.5 text-[13px]"
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
              <label htmlFor="quiet-end">to</label>
              <select
                id="quiet-end"
                value={prefs.quiet_hours_end}
                onChange={(e) => patch({ quiet_hours_end: Number(e.target.value) })}
                className="rounded-lg border border-border bg-background px-2 py-1.5 text-[13px]"
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="mt-2 text-[11px] text-ink/45">
            Email and in-app notifications still arrive. Security notices are never held back.
          </p>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={unavailable || saving || !dirty}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-background hover:bg-ink/85 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save settings
        </button>
        <button
          type="button"
          onClick={() => void test()}
          disabled={unavailable || testing}
          className="inline-flex items-center gap-2 rounded-full border border-border/70 px-4 py-2 text-[13px] text-ink/70 hover:border-ink hover:text-ink disabled:opacity-50"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}{" "}
          Send a test
        </button>
      </div>
      <p className="text-[11px] text-ink/45">
        Phone number or email out of date? Update it in{" "}
        <Link to="/dashboard/account" className="underline hover:text-ink">
          Account
        </Link>
        .
      </p>
    </section>
  );
}
