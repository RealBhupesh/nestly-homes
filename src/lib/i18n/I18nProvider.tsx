import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  LOCALE_TAG,
  createTranslator,
  detectLocale,
  isLocale,
  type Locale,
  type TFunction,
} from "./core";
import { formatCurrency, formatDate, formatNumber } from "./format";
import { en } from "./en";
import { hi } from "./hi";
import { mr } from "./mr";

export const DICTIONARIES = { en, hi, mr } as const;

export interface I18nContextValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: TFunction;
  formatNumber: (n: number, opts?: Intl.NumberFormatOptions) => string;
  formatCurrency: (n: number, opts?: { compact?: boolean; decimals?: number }) => string;
  formatDate: (d: Date | string | number, opts?: Intl.DateTimeFormatOptions) => string;
}

function makeValue(locale: Locale, setLocale: (l: Locale) => void): I18nContextValue {
  return {
    locale,
    setLocale,
    t: createTranslator(DICTIONARIES, locale),
    formatNumber: (n, opts) => formatNumber(n, locale, opts),
    formatCurrency: (n, opts) => formatCurrency(n, locale, opts),
    formatDate: (d, opts) => formatDate(d, locale, opts),
  };
}

// Outside a provider (tests, isolated components) fall back to English.
const FALLBACK = makeValue(DEFAULT_LOCALE, () => {});
const I18nContext = createContext<I18nContextValue>(FALLBACK);

function readSaved(): string | null {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Provides the current locale. SSR and the first client render always use
 * English so hydration matches; the saved/browser locale is applied right
 * after mount, and <html lang> is updated to match.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);

  useEffect(() => {
    const langs =
      typeof navigator !== "undefined" ? (navigator.languages ?? [navigator.language]) : [];
    setLocaleState(detectLocale(readSaved(), langs));
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOCALE_STORAGE_KEY && isLocale(e.newValue)) setLocaleState(e.newValue);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = LOCALE_TAG[locale];
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    if (!isLocale(l)) return;
    setLocaleState(l);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, l);
    } catch {
      // storage blocked: choice lasts for this page view only
    }
  }, []);

  const value = useMemo(() => makeValue(locale, setLocale), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Full i18n context: locale, setLocale, t and formatters. */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

/** Translation function: t("units.bhk", { count: 2 }) → "2 BHK". */
export function useT(): TFunction {
  return useContext(I18nContext).t;
}
