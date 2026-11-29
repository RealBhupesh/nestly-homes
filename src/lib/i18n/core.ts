// Tiny, dependency-free i18n core: types, key lookup, interpolation, fallback.
// React bindings live in ./I18nProvider.tsx; this file is pure and testable.

import type { en } from "./en";

export const LOCALES = ["en", "hi", "mr"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_STORAGE_KEY = "nly:locale";

/** BCP-47 tags used for <html lang> and Intl. */
export const LOCALE_TAG: Record<Locale, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
};

type Widen<T> = T extends string ? string : { readonly [K in keyof T]: Widen<T[K]> };

/** Shape every locale dictionary must match (same keys as en, any strings). */
export type Dictionary = Widen<typeof en>;

type Join<K extends string, P extends string> = `${K}.${P}`;
type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : Join<K, Paths<T[K]>>;
}[keyof T & string];

/** Every valid dotted key, e.g. "nav.search" | "units.bhk". */
export type TKey = Paths<typeof en>;

export type TVars = Record<string, string | number | null | undefined>;
export type TFunction = (key: TKey, vars?: TVars) => string;

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

/** Map a navigator.language value ("hi-IN", "mr", "en-GB") to a supported locale. */
export function matchLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const base = tag.toLowerCase().split(/[-_]/)[0];
  return isLocale(base) ? base : null;
}

/** Look up a dotted path in a nested dictionary. Returns undefined if missing. */
export function lookup(dict: unknown, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

/** Replace {name} placeholders. Unknown / nullish vars are left as "{name}". */
export function interpolate(template: string, vars?: TVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = vars[name];
    return v === undefined || v === null ? m : String(v);
  });
}

/**
 * Translate `key` using `dicts[locale]`, falling back to English, then to the
 * key itself (so a missing string is visible but never crashes the page).
 */
export function translate(
  dicts: Partial<Record<Locale, unknown>>,
  locale: Locale,
  key: string,
  vars?: TVars,
): string {
  const s = lookup(dicts[locale], key) || lookup(dicts[DEFAULT_LOCALE], key);
  return interpolate(s ?? key, vars);
}

export function createTranslator(
  dicts: Partial<Record<Locale, unknown>>,
  locale: Locale,
): TFunction {
  return (key, vars) => translate(dicts, locale, key, vars);
}

/** Pick the initial client locale: saved choice → browser language → en. */
export function detectLocale(
  saved: string | null | undefined,
  languages: readonly string[],
): Locale {
  if (isLocale(saved)) return saved;
  for (const l of languages) {
    const m = matchLocale(l);
    if (m) return m;
  }
  return DEFAULT_LOCALE;
}
