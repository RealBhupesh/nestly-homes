import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { isIos, isStandalone } from "@/lib/pwa";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "nly:install-dismissed";
const DISMISS_DAYS = 30;

function dismissedRecently(): boolean {
  try {
    const t = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
    return Number.isFinite(t) && Date.now() - t < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

function rememberDismiss() {
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
  } catch {
    // storage blocked — the banner just shows again next visit
  }
}

/**
 * Small bottom banner offering "Install Nestly". Uses the browser's
 * `beforeinstallprompt` (Chrome/Edge/Android); on iOS Safari it shows the
 * Share → Add to Home Screen hint instead. Hidden when already installed or
 * dismissed in the last 30 days. Renders nothing during SSR.
 */
export function InstallPrompt({ delayMs = 15_000 }: { delayMs?: number }) {
  const [evt, setEvt] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isStandalone() || dismissedRecently()) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setVisible(false);
      setEvt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    const iosDevice = isIos();
    setIos(iosDevice);
    const t = setTimeout(() => setVisible(true), delayMs);
    return () => {
      clearTimeout(t);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [delayMs]);

  if (!visible || (!evt && !ios)) return null;

  const close = () => {
    rememberDismiss();
    setVisible(false);
  };

  async function install() {
    if (!evt) return;
    await evt.prompt();
    const choice = await evt.userChoice.catch(() => ({ outcome: "dismissed" as const }));
    if (choice.outcome !== "accepted") rememberDismiss();
    setEvt(null);
    setVisible(false);
  }

  return (
    <div
      role="dialog"
      aria-label="Install Nestly"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl border border-border/70 bg-card p-4 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4"
    >
      <div className="flex items-start gap-3">
        <img src="/icons/icon-192.png" alt="" className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium text-ink">Install Nestly</p>
          {evt ? (
            <p className="mt-0.5 text-[12px] text-ink/60">
              Add Nestly to your home screen for quicker access and alerts about new homes.
            </p>
          ) : (
            <p className="mt-0.5 text-[12px] text-ink/60">
              Tap <Share className="inline h-3.5 w-3.5 -translate-y-px" aria-label="Share" /> then{" "}
              <span className="font-medium text-ink/80">Add to Home Screen</span>.
            </p>
          )}
          {evt && (
            <button
              type="button"
              onClick={() => void install()}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-[12px] font-medium text-background hover:bg-ink/85"
            >
              <Download className="h-3.5 w-3.5" /> Install
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="Dismiss"
          className="rounded-full p-1 text-ink/45 hover:bg-muted hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
