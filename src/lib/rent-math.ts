// Pure date/period helpers for rent tracking and HRA receipts. Client-safe.
//
// Periods are "YYYY-MM" strings. Indian financial year (FY) runs 1 April –
// 31 March; "FY 2026-27" has fyStartYear = 2026.

export type ReceiptKind = "monthly" | "quarterly" | "annual";

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isPeriod(s: string): boolean {
  return PERIOD_RE.test(s);
}

export function toPeriod(year: number, month1: number): string {
  return `${year}-${String(month1).padStart(2, "0")}`;
}

export function parsePeriod(p: string): { year: number; month: number } {
  const m = PERIOD_RE.exec(p);
  if (!m) throw new Error(`Bad period: ${p}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

export function addMonths(p: string, n: number): string {
  const { year, month } = parsePeriod(p);
  const idx = year * 12 + (month - 1) + n;
  return toPeriod(Math.floor(idx / 12), (idx % 12) + 1);
}

export function comparePeriods(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Inclusive list of periods from `from` to `to`. Empty if from > to. Capped at 600. */
export function periodRange(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  while (comparePeriods(cur, to) <= 0 && out.length < 600) {
    out.push(cur);
    cur = addMonths(cur, 1);
  }
  return out;
}

/** "2026-11-05" (or Date) → "2026-11". */
export function periodOfDate(d: string | Date): string {
  if (typeof d === "string") return d.slice(0, 7);
  return toPeriod(d.getUTCFullYear(), d.getUTCMonth() + 1);
}

export function financialYearOf(p: string): number {
  const { year, month } = parsePeriod(p);
  return month >= 4 ? year : year - 1;
}

export function fyLabel(fyStartYear: number): string {
  return `FY ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, "0")}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function periodLabel(p: string): string {
  const { year, month } = parsePeriod(p);
  return `${MONTHS[month - 1]} ${year}`;
}

export interface ReceiptPeriod {
  key: string;
  label: string;
  months: string[];
}

/**
 * Receipt buckets for one financial year.
 * monthly → 12 buckets, quarterly → 4 (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar),
 * annual → 1.
 */
export function receiptPeriods(kind: ReceiptKind, fyStartYear: number): ReceiptPeriod[] {
  const all = periodRange(toPeriod(fyStartYear, 4), toPeriod(fyStartYear + 1, 3));
  if (kind === "monthly") {
    return all.map((p) => ({ key: p, label: periodLabel(p), months: [p] }));
  }
  if (kind === "quarterly") {
    return [0, 1, 2, 3].map((q) => {
      const months = all.slice(q * 3, q * 3 + 3);
      return {
        key: `${fyStartYear}-Q${q + 1}`,
        label: `Q${q + 1} ${fyLabel(fyStartYear)} (${periodLabel(months[0])} – ${periodLabel(months[2])})`,
        months,
      };
    });
  }
  return [{ key: `${fyStartYear}-FY`, label: fyLabel(fyStartYear), months: all }];
}

/** Restrict months to the tenancy window (end_date null = ongoing, capped at `today`). */
export function clipToTenancy(
  months: string[],
  startDate: string,
  endDate: string | null,
  today: Date = new Date(),
): string[] {
  const start = periodOfDate(startDate);
  const todayP = periodOfDate(today);
  const end = endDate ? periodOfDate(endDate) : todayP;
  const last = comparePeriods(end, todayP) < 0 ? end : todayP;
  return months.filter((m) => comparePeriods(m, start) >= 0 && comparePeriods(m, last) <= 0);
}

/** Financial years a tenancy touches (oldest first), up to today. */
export function tenancyFinancialYears(
  startDate: string,
  endDate: string | null,
  today: Date = new Date(),
): number[] {
  const first = financialYearOf(periodOfDate(startDate));
  const todayP = periodOfDate(today);
  const endP = endDate ? periodOfDate(endDate) : todayP;
  const lastFy = financialYearOf(comparePeriods(endP, todayP) < 0 ? endP : todayP);
  const out: number[] = [];
  for (let y = first; y <= lastFy && out.length < 50; y++) out.push(y);
  return out;
}

/**
 * Employers generally ask for the landlord's PAN when annual rent paid exceeds
 * ₹1,00,000 (CBDT guidance for HRA claims). Informational only.
 */
export const PAN_ANNUAL_RENT_THRESHOLD = 100_000;
export function panLikelyNeeded(monthlyRent: number): boolean {
  return monthlyRent * 12 > PAN_ANNUAL_RENT_THRESHOLD;
}

/** Cash receipts above ₹5,000 conventionally carry a revenue stamp. */
export const REVENUE_STAMP_CASH_THRESHOLD = 5_000;
export function needsRevenueStamp(amount: number, method: string): boolean {
  return method === "cash" && amount > REVENUE_STAMP_CASH_THRESHOLD;
}

/** Calendar date in India (UTC+5:30) as Y/M/D numbers. */
export function istDateParts(now: Date = new Date()): { y: number; m: number; d: number } {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return { y: ist.getUTCFullYear(), m: ist.getUTCMonth() + 1, d: ist.getUTCDate() };
}

/**
 * Rent reminder targeting: the day that is `daysAhead` days after today (IST).
 * A tenancy with due_day === target.day gets a reminder for target.period.
 */
export function reminderTarget(
  now: Date = new Date(),
  daysAhead = 3,
): { day: number; period: string } {
  const { y, m, d } = istDateParts(now);
  const t = new Date(Date.UTC(y, m - 1, d + daysAhead));
  return { day: t.getUTCDate(), period: toPeriod(t.getUTCFullYear(), t.getUTCMonth() + 1) };
}

/** Due date (ISO yyyy-mm-dd) for a period and due day (1–28). */
export function dueDateFor(period: string, dueDay: number): string {
  return `${period}-${String(Math.min(28, Math.max(1, dueDay))).padStart(2, "0")}`;
}
