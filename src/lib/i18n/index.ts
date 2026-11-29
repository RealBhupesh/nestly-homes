// Public entry for i18n. Usage:
//   import { useT, LanguageSwitcher } from "@/lib/i18n";
//   const t = useT(); t("units.bhk", { count: 2 })
export {
  LOCALES,
  DEFAULT_LOCALE,
  LOCALE_TAG,
  LOCALE_STORAGE_KEY,
  isLocale,
  matchLocale,
  detectLocale,
  interpolate,
  translate,
  createTranslator,
  type Locale,
  type Dictionary,
  type TKey,
  type TVars,
  type TFunction,
} from "./core";
export { formatNumber, formatCurrency, formatDate, intlLocale } from "./format";
export { I18nProvider, useI18n, useT, DICTIONARIES, type I18nContextValue } from "./I18nProvider";
export { LanguageSwitcher } from "./LanguageSwitcher";
export { en } from "./en";
