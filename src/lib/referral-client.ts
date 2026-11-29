// Browser-side referral capture: remember `?ref=CODE` from a landing URL,
// then attach it once the visitor has an account (see <ReferralCapture />).

const KEY = "nestly:ref:v1";
const MAX_AGE_MS = 30 * 86_400_000;
const CODE_RE = /^[A-Z0-9]{4,16}$/;

export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const c = raw.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

/** Store `?ref=` from the current URL (or the given search string). Returns the code if found. */
export function captureReferralFromUrl(search?: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(search ?? window.location.search);
    const code = normalizeReferralCode(params.get("ref"));
    if (!code) return null;
    localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }));
    return code;
  } catch {
    return null;
  }
}

export function getStoredReferral(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { code?: string; at?: number };
    if (!v.at || Date.now() - v.at > MAX_AGE_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    return normalizeReferralCode(v.code);
  } catch {
    return null;
  }
}

export function clearStoredReferral(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* noop */
  }
}

export function referralShareUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/auth?ref=${encodeURIComponent(code)}`;
}
