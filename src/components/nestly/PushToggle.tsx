import { useEffect, useState } from "react";
import { BellOff, BellRing, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import {
  disablePush,
  enablePush,
  getPushState,
  isIos,
  isStandalone,
  type PushState,
} from "@/lib/pwa";

/**
 * Per-device switch for browser push notifications. `publicKey` lets the page
 * pass the VAPID key from getMyPrefs (falls back to VITE_VAPID_PUBLIC_KEY).
 */
export function PushToggle({
  publicKey,
  onChange,
}: {
  publicKey?: string | null;
  onChange?: (on: boolean) => void;
}) {
  const [state, setState] = useState<PushState | "checking">("checking");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getPushState(publicKey)
      .then((s) => alive && setState(s))
      .catch(() => alive && setState("unsupported"));
    return () => {
      alive = false;
    };
  }, [publicKey]);

  async function toggle(next: boolean) {
    setBusy(true);
    try {
      if (next) {
        await enablePush(publicKey);
        setState("on");
        toast.success("Notifications on for this device");
      } else {
        await disablePush();
        setState("off");
        toast.success("Notifications off for this device");
      }
      onChange?.(next);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change notifications");
      setState(await getPushState(publicKey).catch(() => "unsupported" as const));
    } finally {
      setBusy(false);
    }
  }

  const iosHint = isIos() && !isStandalone();
  const description =
    state === "checking"
      ? "Checking this browser…"
      : state === "unsupported"
        ? iosHint
          ? "On iPhone and iPad, add Nestly to your Home Screen (Share → Add to Home Screen), then turn this on from the installed app."
          : "This browser doesn't support push notifications."
        : state === "not-configured"
          ? "Push notifications aren't set up on Nestly yet."
          : state === "denied"
            ? "Notifications are blocked for Nestly. Allow them in your browser's site settings, then reload."
            : state === "on"
              ? "This device will get alerts even when Nestly isn't open."
              : "Get alerts on this device even when Nestly isn't open.";

  const disabled =
    busy ||
    state === "checking" ||
    state === "unsupported" ||
    state === "not-configured" ||
    state === "denied";

  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-border/70 bg-card px-4 py-3.5">
      <div className="flex min-w-0 gap-3">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-ink/65">
          {state === "on" ? <BellRing className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
        </span>
        <div className="min-w-0">
          <label htmlFor="push-toggle" className="text-[14px] font-medium text-ink">
            Push on this device
          </label>
          <p className="mt-0.5 text-[12px] text-ink/55">{description}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 pt-1">
        {busy && <Loader2 className="h-4 w-4 animate-spin text-ink/40" />}
        <Switch
          id="push-toggle"
          checked={state === "on"}
          disabled={disabled}
          onCheckedChange={(v) => void toggle(v)}
        />
      </div>
    </div>
  );
}
