import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNowStrict } from "date-fns";
import {
  Bell,
  CalendarDays,
  CheckCheck,
  HandCoins,
  Loader2,
  MessageSquare,
  Search,
  ShieldAlert,
  Users,
  UserRoundPlus,
  Wallet,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  listMyNotifications,
  markNotificationsRead,
  type NotificationRow,
} from "@/lib/notifications.functions";
import type { NotificationKind } from "@/lib/notification-prefs";
import { cn } from "@/lib/utils";

export const NOTIFICATION_KIND_ICON: Record<NotificationKind, typeof Bell> = {
  message: MessageSquare,
  tour: CalendarDays,
  offer: HandCoins,
  alert: Search,
  group: Users,
  roommate: UserRoundPlus,
  rent: Wallet,
  system: ShieldAlert,
};

export function timeAgo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (Date.now() - d.getTime() < 60_000) return "just now";
  return `${formatDistanceToNowStrict(d)} ago`;
}

type FeedState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "error" }
  | { status: "ready"; items: NotificationRow[]; unread: number };

/**
 * Bell icon with live unread badge and a dropdown of recent notifications.
 * Renders nothing for signed-out visitors.
 */
export function NotificationBell({ className }: { className?: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FeedState>({ status: "loading" });
  const [marking, setMarking] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const res = await listMyNotifications({ data: { limit: 12 } });
      if (!alive.current) return;
      if ("unavailable" in res) setState({ status: "unavailable" });
      else setState({ status: "ready", items: res.items, unread: res.unread });
    } catch {
      if (alive.current) setState((s) => (s.status === "ready" ? s : { status: "error" }));
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    void load();
    let t: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void load(), 300);
    };
    const ch = supabase
      .channel(`notif-bell-${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        refresh,
      )
      .subscribe();
    return () => {
      if (t) clearTimeout(t);
      supabase.removeChannel(ch);
    };
  }, [user?.id, load]);

  if (!user) return null;

  const unread = state.status === "ready" ? state.unread : 0;

  async function markAll() {
    if (state.status !== "ready" || unread === 0) return;
    setMarking(true);
    const now = new Date().toISOString();
    setState({
      ...state,
      unread: 0,
      items: state.items.map((n) => ({ ...n, read_at: n.read_at ?? now })),
    });
    try {
      await markNotificationsRead({ data: { all: true } });
    } catch {
      void load();
    } finally {
      setMarking(false);
    }
  }

  async function openItem(n: NotificationRow) {
    setOpen(false);
    if (!n.read_at && state.status === "ready") {
      setState({
        ...state,
        unread: Math.max(0, state.unread - 1),
        items: state.items.map((x) =>
          x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x,
        ),
      });
      markNotificationsRead({ data: { ids: [n.id] } }).catch(() => {});
    }
    if (n.url) navigate({ to: n.url });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
          className={cn(
            "relative grid h-9 w-9 place-items-center rounded-full text-ink/70 transition hover:bg-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <Bell className="h-[18px] w-[18px]" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-coral px-1 text-[10px] font-semibold leading-none text-white">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,22rem)] rounded-2xl p-0">
        <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <p className="text-[13px] font-medium text-ink">Notifications</p>
          {unread > 0 && (
            <button
              type="button"
              onClick={markAll}
              disabled={marking}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] text-ink/60 hover:bg-muted hover:text-ink disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </button>
          )}
        </div>

        <div className="max-h-[60vh] overflow-y-auto">
          {state.status === "loading" && (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink/50">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          )}
          {state.status === "error" && (
            <div className="px-4 py-10 text-center text-[13px] text-ink/55">
              Couldn't load notifications.{" "}
              <button onClick={() => void load()} className="underline hover:text-ink">
                Retry
              </button>
            </div>
          )}
          {state.status === "unavailable" && (
            <p className="px-4 py-10 text-center text-[13px] text-ink/55">
              Notifications are being switched on — check back soon.
            </p>
          )}
          {state.status === "ready" && state.items.length === 0 && (
            <div className="px-4 py-10 text-center">
              <Bell className="mx-auto h-5 w-5 text-ink/30" />
              <p className="mt-2 text-[13px] text-ink/60">You're all caught up.</p>
            </div>
          )}
          {state.status === "ready" && state.items.length > 0 && (
            <ul className="divide-y divide-border/60">
              {state.items.map((n) => {
                const Icon = NOTIFICATION_KIND_ICON[n.kind] ?? Bell;
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => void openItem(n)}
                      className={cn(
                        "flex w-full gap-3 px-4 py-3 text-left transition hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none",
                        !n.read_at && "bg-coral/[0.04]",
                      )}
                    >
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-muted text-ink/65">
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start gap-2">
                          <span
                            className={cn(
                              "line-clamp-2 flex-1 text-[13px] leading-snug text-ink",
                              !n.read_at && "font-medium",
                            )}
                          >
                            {n.title}
                          </span>
                          {!n.read_at && (
                            <span
                              className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-coral"
                              aria-label="Unread"
                            />
                          )}
                        </span>
                        {n.body && (
                          <span className="mt-0.5 line-clamp-2 block text-[12px] text-ink/55">
                            {n.body}
                          </span>
                        )}
                        <span className="mt-1 block text-[11px] text-ink/40">
                          {timeAgo(n.created_at)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-border/70 px-4 py-2.5 text-center">
          <Link
            to="/dashboard/notifications"
            onClick={() => setOpen(false)}
            className="text-[12px] font-medium text-ink/70 hover:text-ink"
          >
            See all & settings
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
