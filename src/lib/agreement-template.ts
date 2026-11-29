// Pure helpers + schema for the Maharashtra leave & licence agreement template.
// Shared by client (form + printable document) and server (validation).
import { z } from "zod";

export const MAX_LICENCE_MONTHS = 60;
export const DEFAULT_LICENCE_MONTHS = 11;
export const IGR_URL = "https://igrmaharashtra.gov.in";

const party = z.object({
  name: z.string().trim().max(120).default(""),
  age: z.string().trim().max(3).default(""),
  occupation: z.string().trim().max(80).default(""),
  address: z.string().trim().max(400).default(""),
  phone: z.string().trim().max(20).default(""),
  email: z.string().trim().max(120).default(""),
  idProof: z.string().trim().max(80).default(""),
});

export const agreementDataSchema = z.object({
  licensor: party.default({}),
  licensee: party.default({}),
  property: z
    .object({
      address: z.string().trim().max(500).default(""),
      city: z.string().trim().max(80).default("Pune"),
      pincode: z.string().trim().max(10).default(""),
      description: z.string().trim().max(300).default(""),
      carpetAreaSqft: z.string().trim().max(8).default(""),
    })
    .default({}),
  startDate: z.string().trim().max(10).default(""),
  periodMonths: z.number().int().min(1).max(MAX_LICENCE_MONTHS).default(DEFAULT_LICENCE_MONTHS),
  rent: z.number().int().min(0).max(10_000_000).default(0),
  rentDueDay: z.number().int().min(1).max(28).default(5),
  deposit: z.number().int().min(0).max(100_000_000).default(0),
  escalationPct: z.number().min(0).max(50).default(5),
  lockInMonths: z.number().int().min(0).max(MAX_LICENCE_MONTHS).default(0),
  noticeMonths: z.number().int().min(0).max(6).default(1),
  maintenanceIncluded: z.boolean().default(true),
  maintenanceAmount: z.number().int().min(0).max(1_000_000).default(0),
  maintenancePaidBy: z.enum(["licensor", "licensee"]).default("licensor"),
  electricityPaidBy: z.enum(["licensor", "licensee"]).default("licensee"),
  waterPaidBy: z.enum(["licensor", "licensee"]).default("licensee"),
  gasPaidBy: z.enum(["licensor", "licensee"]).default("licensee"),
  utilitiesNote: z.string().trim().max(500).default(""),
  permittedOccupants: z.number().int().min(1).max(30).default(2),
  occupantsNote: z.string().trim().max(300).default(""),
  furniture: z
    .array(
      z.object({
        item: z.string().trim().max(80),
        qty: z.number().int().min(0).max(999).default(1),
      }),
    )
    .max(80)
    .default([]),
  extraTerms: z.string().trim().max(3000).default(""),
  witnesses: z
    .array(
      z.object({
        name: z.string().trim().max(120).default(""),
        address: z.string().trim().max(300).default(""),
      }),
    )
    .max(2)
    .default([
      { name: "", address: "" },
      { name: "", address: "" },
    ]),
});

export type AgreementData = z.infer<typeof agreementDataSchema>;
export type AgreementParty = AgreementData["licensor"];

export function defaultAgreement(): AgreementData {
  return agreementDataSchema.parse({});
}

/** Fill any missing keys (older saved drafts) with defaults. */
export function normalizeAgreement(raw: unknown): AgreementData {
  const r = agreementDataSchema.safeParse(raw ?? {});
  return r.success ? r.data : defaultAgreement();
}

/** Things that must be filled before the agreement can be marked final. */
export function missingForFinal(d: AgreementData): string[] {
  const m: string[] = [];
  if (!d.licensor.name) m.push("Licensor name");
  if (!d.licensor.address) m.push("Licensor address");
  if (!d.licensee.name) m.push("Licensee name");
  if (!d.licensee.address) m.push("Licensee permanent address");
  if (!d.property.address) m.push("Property address");
  if (!d.startDate) m.push("Licence start date");
  if (!d.rent) m.push("Monthly licence fee (rent)");
  if (d.lockInMonths > d.periodMonths) m.push("Lock-in can't be longer than the licence period");
  return m;
}

export function addMonths(iso: string, months: number): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, mo, da] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + months, da));
  return d;
}

/** Last day of the licence (start + months − 1 day). */
export function endDate(iso: string, months: number): Date | null {
  const d = addMonths(iso, months);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

export function formatDate(d: Date | string | null): string {
  if (!d) return "____________";
  const date = typeof d === "string" ? addMonths(d, 0) : d;
  if (!date || Number.isNaN(date.getTime())) return "____________";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatINR(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? twoDigits(r) : ""].filter(Boolean).join(" ");
}

/** Indian numbering system: 1,50,000 → "One Lakh Fifty Thousand". */
export function amountInWords(amount: number): string {
  let n = Math.floor(Math.abs(amount));
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${crore >= 100 ? threeDigits(crore) : twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  return parts.join(" ");
}

/** Month-by-month licence fee with escalation applied every 12 months. */
export function rentSchedule(
  d: Pick<AgreementData, "rent" | "periodMonths" | "escalationPct">,
): { fromMonth: number; toMonth: number; rent: number }[] {
  const rows: { fromMonth: number; toMonth: number; rent: number }[] = [];
  let rent = d.rent;
  for (let start = 1; start <= d.periodMonths; start += 12) {
    rows.push({ fromMonth: start, toMonth: Math.min(start + 11, d.periodMonths), rent });
    rent = Math.round(rent * (1 + d.escalationPct / 100));
  }
  return rows;
}

export function totalRent(d: Pick<AgreementData, "rent" | "periodMonths" | "escalationPct">) {
  return rentSchedule(d).reduce((s, r) => s + r.rent * (r.toMonth - r.fromMonth + 1), 0);
}

/**
 * Indicative stamp duty under Article 36A of the Maharashtra Stamp Act:
 * 0.25% of (total licence fee for the period + notional interest at 10% p.a.
 * on the refundable deposit for the period), rounded up to the next ₹100,
 * minimum ₹100. Registration fee is typically ₹1,000 in municipal-corporation
 * areas (₹500 elsewhere), plus document-handling charges. Always confirm on
 * the IGR Maharashtra calculator.
 */
export function estimateStampDuty(d: AgreementData) {
  const rentTotal = totalRent(d);
  const depositInterest = d.deposit * 0.1 * (d.periodMonths / 12);
  const raw = 0.0025 * (rentTotal + depositInterest);
  const stampDuty = Math.max(100, Math.ceil(raw / 100) * 100);
  return {
    rentTotal,
    depositInterest: Math.round(depositInterest),
    stampDuty,
    registrationFee: 1000,
  };
}

export function partyLabel(who: "licensor" | "licensee"): string {
  return who === "licensor" ? "the Licensor" : "the Licensee";
}
