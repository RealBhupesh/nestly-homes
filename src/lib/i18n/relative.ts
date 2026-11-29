// "3 days ago" / "3 दिन पहले" / "3 दिवसांपूर्वी" via Intl.RelativeTimeFormat.
// Used instead of date-fns' formatDistanceToNow so the phrase follows the
// active locale. Output depends on the current time, so (as before) only use
// it for text that is fine to differ slightly between server and client.

import { intlLocale } from "./format";
import type { Locale } from "./core";

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["second", 60],
  ["minute", 60],
  ["hour", 24],
  ["day", 7],
  ["week", 4.345],
  ["month", 12],
  ["year", Infinity],
];

export function formatRelative(
  d: Date | string | number,
  locale: Locale,
  now: number = Date.now(),
): string {
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return "";
  let value = (date.getTime() - now) / 1000;
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: "auto" });
  for (const [unit, size] of STEPS) {
    if (Math.abs(value) < size) return rtf.format(Math.round(value), unit);
    value /= size;
  }
  return rtf.format(Math.round(value), "year");
}
