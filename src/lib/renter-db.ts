// Shared helpers for the renter-tools server functions (offers, video tours,
// roommates, rent groups). Pure — safe to import anywhere.

/** Messages scoring at or above this are delivered with a warning banner + a risk flag. */
export const MESSAGE_RISK_FLAG_THRESHOLD = 40;

export const FEATURE_UNAVAILABLE = "This feature is being switched on — check back soon.";

export interface PgErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

/** True when a table/relation is missing (migration not applied yet). */
export function isMissingRelation(err: PgErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  const msg = `${err.message ?? ""} ${err.details ?? ""}`;
  return /relation .* does not exist|Could not find the table|schema cache/i.test(msg);
}

/** True when a column is missing (migration not applied yet). */
export function isMissingColumn(err: PgErrorLike | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  const msg = `${err.message ?? ""} ${err.details ?? ""}`;
  return /column .* does not exist|Could not find the .* column/i.test(msg);
}

export function isMissingSchema(err: PgErrorLike | null | undefined): boolean {
  return isMissingRelation(err) || isMissingColumn(err);
}

/** Turn a DB error into a user-facing Error. */
export function friendlyDbError(err: PgErrorLike | null | undefined, fallback?: string): Error {
  if (isMissingSchema(err)) return new Error(FEATURE_UNAVAILABLE);
  const msg = err?.message ?? "";
  // Messages raised by our own triggers are written for humans.
  if (err?.code === "P0001" && msg) return new Error(msg);
  return new Error(fallback ?? (msg || "Something went wrong. Please try again."));
}

/** First name for display ("Priya Sharma" -> "Priya"). */
export function firstName(name: string | null | undefined, fallback = "Member"): string {
  const n = (name ?? "").trim();
  if (!n) return fallback;
  return n.split(/\s+/)[0].slice(0, 40);
}

/** URL-safe random string (crypto-strong) of the given length. */
export function randomToken(length = 24): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  // 248 = 62 * 4: reject bytes above it to avoid modulo bias.
  let i = 0;
  while (out.length < length) {
    if (i >= bytes.length) {
      globalThis.crypto.getRandomValues(bytes);
      i = 0;
    }
    const b = bytes[i++];
    if (b < 248) out += alphabet[b % 62];
  }
  return out;
}

/** Fresh, unguessable Jitsi Meet room URL for a video tour. */
export function newJitsiRoomUrl(): string {
  return `https://meet.jit.si/Nestly-${randomToken(20)}`;
}

export const JITSI_URL_RE = /^https:\/\/meet\.jit\.si\/Nestly-[A-Za-z0-9]{16,64}$/;
