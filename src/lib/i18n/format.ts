// Number / currency / date formatting per locale via Intl.
// Marathi defaults to Devanagari digits in CLDR; Pune listings (and payment
// apps) use Latin digits for prices, so we force `nu-latn` for consistency.

import { LOCALE_TAG, type Locale } from "./core";

export function intlLocale(locale: Locale): string {
  return `${LOCALE_TAG[locale]}-u-nu-latn`;
}

const cache = new Map<string, Intl.NumberFormat>();
function nf(locale: Locale, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(intlLocale(locale), opts);
    cache.set(key, f);
  }
  return f;
}

/** 125000 → "1,25,000" (Indian digit grouping). */
export function formatNumber(
  n: number,
  locale: Locale,
  opts: Intl.NumberFormatOptions = {},
): string {
  if (!Number.isFinite(n)) return "";
  return nf(locale, { maximumFractionDigits: 2, ...opts }).format(n);
}

/**
 * Rupee amounts. `compact` gives lakh/crore short forms ("₹1.2L", "₹2.5Cr" in
 * English; "₹1.2 लाख" in Hindi/Marathi via the dictionary units).
 */
export function formatCurrency(
  n: number,
  locale: Locale,
  opts: { compact?: boolean; decimals?: number } = {},
): string {
  if (!Number.isFinite(n)) return "";
  if (opts.compact && Math.abs(n) >= 100_000) {
    const crore = Math.abs(n) >= 10_000_000;
    const value = n / (crore ? 10_000_000 : 100_000);
    const num = formatNumber(value, locale, { maximumFractionDigits: opts.decimals ?? 2 });
    if (locale === "en") return `₹${num}${crore ? "Cr" : "L"}`;
    const word = crore ? (locale === "hi" ? "करोड़" : "कोटी") : "लाख";
    return `₹${num} ${word}`;
  }
  return nf(locale, {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: opts.decimals ?? 0,
    minimumFractionDigits: 0,
  }).format(n);
}

export function formatDate(
  d: Date | string | number,
  locale: Locale,
  opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "Asia/Kolkata", ...opts }).format(
    date,
  );
}
