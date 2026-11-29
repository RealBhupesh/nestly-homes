// Turning a WhatsApp-style listing message into a structured listing DRAFT.
// Pure helpers (no I/O): a regex fallback parser for when AI isn't
// configured, a sanitizer for AI output, and a mapper to a `listings` row.
// Drafts are always created with status 'draft' — never auto-published.

import { AMENITY_OPTIONS, FURNISHINGS, PROPERTY_TYPES } from "@/lib/listing-schema";

export type DraftPropertyType = (typeof PROPERTY_TYPES)[number];
export type DraftFurnishing = (typeof FURNISHINGS)[number];

export interface ImportedDraft {
  title: string;
  description: string;
  mode: "rent" | "sale";
  property_type: DraftPropertyType;
  furnishing: DraftFurnishing;
  bedrooms: number;
  bathrooms: number;
  area_sqft: number | null;
  price_amount: number;
  deposit_amount: number | null;
  locality: string | null;
  address_line: string | null;
  city: string;
  amenities: string[];
  available_from: string | null;
  contact_phone: string | null;
}

export const MAX_IMPORT_CHARS = 4000;

/** Pune localities we can recognise without AI (longest names first when matching). */
export const PUNE_LOCALITIES = [
  "Koregaon Park",
  "Kalyani Nagar",
  "Viman Nagar",
  "Shivaji Nagar",
  "Pimple Saudagar",
  "Pimple Nilakh",
  "Pimple Gurav",
  "Sinhagad Road",
  "Model Colony",
  "Salunke Vihar",
  "Keshav Nagar",
  "Karve Nagar",
  "Magarpatta",
  "Hinjewadi",
  "Balewadi",
  "Bavdhan",
  "Baner",
  "Aundh",
  "Wakad",
  "Kothrud",
  "Kharadi",
  "Hadapsar",
  "Deccan",
  "Warje",
  "Kondhwa",
  "NIBM",
  "Undri",
  "Wanowrie",
  "Yerawada",
  "Vishrantwadi",
  "Dhanori",
  "Lohegaon",
  "Wagholi",
  "Pashan",
  "Sus",
  "Ravet",
  "Pimpri",
  "Chinchwad",
  "Nigdi",
  "Akurdi",
  "Bhosari",
  "Sangvi",
  "Katraj",
  "Bibwewadi",
  "Swargate",
  "Erandwane",
  "Mundhwa",
  "Tathawade",
  "Punawale",
  "Moshi",
  "Camp",
  "Kalyani",
].sort((a, b) => b.length - a.length);

const AMENITY_KEYWORDS: Array<[RegExp, (typeof AMENITY_OPTIONS)[number]]> = [
  [/\bwi-?fi\b|\binternet\b|\bbroadband\b/i, "Wi-Fi"],
  [/\bac\b|\bair ?condition/i, "AC"],
  [/\bgeyser\b|\bhot water\b/i, "Geyser"],
  [/\bparking\b|\bcar park\b|\bbike park/i, "Parking"],
  [/\blift\b|\belevator\b/i, "Lift"],
  [/\bpower back ?up\b|\bpower-backup\b|\binverter\b|\bdg back/i, "Power backup"],
  [/\bsecurity\b|\bguard\b|\bcctv\b|\bgated\b/i, "Security"],
  [/\bbalcon(y|ies)\b/i, "Balcony"],
  [/\bkitchen\b|\bmodular kitchen\b/i, "Kitchen"],
  [/\bwashing machine\b|\bwasher\b|\blaundry\b/i, "Washing machine"],
  [/\bfridge\b|\brefrigerator\b/i, "Refrigerator"],
  [/\bgym\b/i, "Gym"],
  [/\bpets? (allowed|friendly|ok)\b|\bpet-friendly\b/i, "Pet friendly"],
  [/\bstudy (desk|table)\b|\bwork desk\b/i, "Study desk"],
];

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/** "25k" → 25000, "1.2 lakh" → 120000, "25,000" → 25000, "1.5 cr" → 15000000. */
export function parseAmount(raw: string): number | null {
  const m = raw
    .toLowerCase()
    .replace(/,/g, "")
    .match(/(\d+(?:\.\d+)?)\s*(k|thousand|l|lac|lakh|lakhs|cr|crore|crores)?\b/);
  if (!m) return null;
  let n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = m[2];
  if (unit === "k" || unit === "thousand") n *= 1_000;
  else if (unit && /^(l|lac|lakh|lakhs)$/.test(unit)) n *= 100_000;
  else if (unit && /^(cr|crore|crores)$/.test(unit)) n *= 10_000_000;
  return Math.round(n);
}

const AMOUNT = String.raw`(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?\s*(?:k|thousand|lakhs?|lac|l|cr|crores?)?)(?![\d,.]|\s*months?)`;

function findAmountNear(text: string, keyword: string): number | null {
  const after = new RegExp(String.raw`\b(?:${keyword})\b[^\d₹\n]{0,20}${AMOUNT}`, "i").exec(text);
  if (after) return parseAmount(after[1]);
  const before = new RegExp(
    String.raw`${AMOUNT}\s*(?:/-)?\s*(?:per month|pm|/month|/mo)?\s*(?:${keyword})\b`,
    "i",
  ).exec(text);
  if (before) return parseAmount(before[1]);
  return null;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Best-effort "available from" parsing. Returns YYYY-MM-DD or null. */
export function parseAvailableFrom(text: string, now = new Date()): string | null {
  const t = text.toLowerCase();
  if (/\b(immediate(ly)?|ready to move|available now)\b/.test(t)) return toIsoDate(now);
  const ctx =
    /(available|availability|from|move[- ]in|possession)[^\n]{0,40}/i.exec(text)?.[0] ?? "";
  if (!ctx) return null;
  // 1st Dec / 1 December / Dec 1
  const dm = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})/i.exec(ctx) ?? null;
  const md = /([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(ctx) ?? null;
  let day: number | null = null;
  let month: number | null = null;
  if (dm && MONTHS[dm[2].slice(0, 4).toLowerCase()] !== undefined) {
    day = Number(dm[1]);
    month = MONTHS[dm[2].slice(0, 4).toLowerCase()];
  } else if (dm && MONTHS[dm[2].slice(0, 3).toLowerCase()] !== undefined) {
    day = Number(dm[1]);
    month = MONTHS[dm[2].slice(0, 3).toLowerCase()];
  } else if (md && MONTHS[md[1].slice(0, 3).toLowerCase()] !== undefined) {
    day = Number(md[2]);
    month = MONTHS[md[1].slice(0, 3).toLowerCase()];
  } else {
    const num = /(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/.exec(ctx);
    if (num) {
      day = Number(num[1]);
      month = Number(num[2]) - 1;
      if (num[3]) {
        const y = Number(num[3].length === 2 ? `20${num[3]}` : num[3]);
        const d = new Date(y, month, day);
        return d.getMonth() === month ? toIsoDate(d) : null;
      }
    }
  }
  if (day == null || month == null || day < 1 || day > 31 || month < 0 || month > 11) return null;
  let d = new Date(now.getFullYear(), month, day);
  // A date more than ~2 months in the past most likely means next year.
  if (d.getTime() < now.getTime() - 60 * 86_400_000)
    d = new Date(now.getFullYear() + 1, month, day);
  return d.getMonth() === month ? toIsoDate(d) : null;
}

function findLocality(text: string): string | null {
  for (const loc of PUNE_LOCALITIES) {
    const re = new RegExp(String.raw`\b${loc.replace(/ /g, String.raw`\s+`)}\b`, "i");
    if (re.test(text)) return loc === "Kalyani" ? "Kalyani Nagar" : loc;
  }
  const near = /\b(?:in|at|near|location[:\s-]*)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/.exec(
    text,
  );
  return near ? near[1] : null;
}

function findPhone(text: string): string | null {
  const m = /(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5})\b/.exec(text);
  if (!m) return null;
  return `+91${m[1].replace(/\D/g, "")}`;
}

/** Regex-only extraction. Never invents values: unknowns stay null/defaults. */
export function parseListingMessage(input: string, now = new Date()): ImportedDraft {
  const text = input.slice(0, MAX_IMPORT_CHARS);
  const lower = text.toLowerCase();

  const isSale =
    /\b(for sale|sale|sell|selling|resale)\b/.test(lower) && !/\bfor rent\b/.test(lower);
  const mode: "rent" | "sale" = isSale ? "sale" : "rent";

  let property_type: DraftPropertyType = "apartment";
  let bedrooms = 1;
  const bhk = /(\d)\s*\.?\s*(?:bhk|bed ?rooms?|br)\b/i.exec(text);
  if (/\b(pg|paying guest|hostel|co-?living)\b/i.test(text)) property_type = "pg";
  else if (/\b1\s*rk\b|\bstudio\b/i.test(text)) property_type = "studio";
  else if (/\b(bungalow|row ?house|villa|independent house)\b/i.test(text)) property_type = "house";
  else if (!bhk && /\b(single|private|sharing|shared) room\b|\broom (for|available)\b/i.test(text))
    property_type = "room";
  if (bhk) bedrooms = Math.min(20, Number(bhk[1]));
  if (property_type === "studio" || property_type === "room" || property_type === "pg") {
    bedrooms = bhk ? bedrooms : 1;
  }

  const bathMatch = /(\d)\s*(?:bath(?:room)?s?|washrooms?|toilets?)\b/i.exec(text);
  const bathrooms = bathMatch
    ? Math.min(20, Number(bathMatch[1]))
    : Math.max(1, Math.min(bedrooms, 3));

  let furnishing: DraftFurnishing = "unfurnished";
  if (/\bsemi[\s-]?furnished\b/i.test(text)) furnishing = "semi";
  else if (/\bunfurnished\b|\bnon[\s-]?furnished\b/i.test(text)) furnishing = "unfurnished";
  else if (/\b(fully[\s-]?)?furnished\b/i.test(text)) furnishing = "furnished";

  const areaM = /(\d[\d,]{2,6})\s*(?:sq\.?\s*ft|sqft|sft|square feet|carpet)/i.exec(text);
  const area_sqft = areaM ? Math.min(100000, Number(areaM[1].replace(/,/g, ""))) : null;

  let price_amount =
    findAmountNear(text, mode === "sale" ? "price|asking|cost|expected" : "rent|rental|price") ?? 0;
  if (!price_amount) {
    const any = new RegExp(
      String.raw`(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?\s*(?:k|lakhs?|lac|l|cr)?)`,
      "i",
    ).exec(text);
    if (any) price_amount = parseAmount(any[1]) ?? 0;
  }
  let deposit_amount = findAmountNear(text, "deposit|security deposit|advance");
  const monthsDep = /(\d{1,2})\s*months?\s*(?:rent\s*)?(?:as\s*)?(?:deposit|advance)/i.exec(text);
  if (monthsDep && price_amount) deposit_amount = Number(monthsDep[1]) * price_amount;
  // "Rent 25k deposit 1L" — guard against reading the deposit as the rent.
  if (deposit_amount != null && price_amount === deposit_amount && monthsDep == null) {
    const rentOnly = findAmountNear(text, "rent");
    if (rentOnly && rentOnly !== deposit_amount) price_amount = rentOnly;
  }

  const amenities = AMENITY_KEYWORDS.filter(([re]) => re.test(text)).map(([, a]) => a);
  const locality = findLocality(text);
  const city = /\bpcmc|pimpri|chinchwad\b/i.test(text) ? "Pimpri-Chinchwad" : "Pune";

  const typeLabel =
    property_type === "pg"
      ? "PG"
      : property_type === "studio"
        ? "Studio"
        : property_type === "room"
          ? "Room"
          : property_type === "house"
            ? "House"
            : `${bedrooms}BHK`;
  const furnLabel =
    furnishing === "furnished" ? "Furnished " : furnishing === "semi" ? "Semi-furnished " : "";
  const title = `${furnLabel}${typeLabel}${locality ? ` in ${locality}` : ""}`.slice(0, 120);

  return {
    title: title.length >= 4 ? title : "Imported listing",
    description: text.trim().slice(0, 4000),
    mode,
    property_type,
    furnishing,
    bedrooms,
    bathrooms,
    area_sqft,
    price_amount: Math.max(0, Math.min(1_000_000_000, price_amount)),
    deposit_amount:
      deposit_amount != null ? Math.max(0, Math.min(1_000_000_000, deposit_amount)) : null,
    locality,
    address_line: locality,
    city,
    amenities,
    available_from: parseAvailableFrom(text, now),
    contact_phone: findPhone(text),
  };
}

/** Clamp/validate model output, falling back to the regex parse field-by-field. */
export function sanitizeAiDraft(
  raw: Record<string, unknown>,
  fallback: ImportedDraft,
): ImportedDraft {
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const int = (v: unknown, lo: number, hi: number): number | null => {
    const n = typeof v === "string" ? parseAmount(v) : Math.round(Number(v));
    return n != null && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : null;
  };
  const pick = <T extends string>(v: unknown, allowed: readonly T[], dflt: T): T =>
    (allowed as readonly string[]).includes(String(v)) ? (v as T) : dflt;
  const amenSet = new Set<string>(AMENITY_OPTIONS);
  const date = str(raw.available_from, 10);

  return {
    title: str(raw.title, 120) || fallback.title,
    description: str(raw.description, 4000) || fallback.description,
    mode: pick(raw.mode, ["rent", "sale"] as const, fallback.mode),
    property_type: pick(raw.property_type, PROPERTY_TYPES, fallback.property_type),
    furnishing: pick(raw.furnishing, FURNISHINGS, fallback.furnishing),
    bedrooms: int(raw.bedrooms, 0, 20) ?? fallback.bedrooms,
    bathrooms: int(raw.bathrooms, 0, 20) ?? fallback.bathrooms,
    area_sqft: int(raw.area_sqft, 0, 100000) ?? fallback.area_sqft,
    price_amount: int(raw.price_amount, 0, 1_000_000_000) ?? fallback.price_amount,
    deposit_amount: int(raw.deposit_amount, 0, 1_000_000_000) ?? fallback.deposit_amount,
    locality: str(raw.locality, 80) || fallback.locality,
    address_line: str(raw.address_line, 240) || str(raw.locality, 80) || fallback.address_line,
    city: str(raw.city, 80) || fallback.city,
    amenities: Array.isArray(raw.amenities)
      ? Array.from(new Set((raw.amenities as unknown[]).map(String).filter((a) => amenSet.has(a))))
      : fallback.amenities,
    available_from: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : fallback.available_from,
    contact_phone: fallback.contact_phone,
  };
}

/** Insert payload for public.listings. Always a draft. */
export function draftToListingRow(draft: ImportedDraft, ownerId: string) {
  const address = (draft.address_line || draft.locality || "").trim();
  return {
    owner_id: ownerId,
    status: "draft" as const,
    title: draft.title.length >= 4 ? draft.title : "Imported listing",
    description: draft.description,
    mode: draft.mode,
    property_type: draft.property_type,
    furnishing: draft.furnishing,
    bedrooms: draft.bedrooms,
    bathrooms: draft.bathrooms,
    area_sqft: draft.area_sqft,
    price_amount: draft.price_amount,
    deposit_amount: draft.deposit_amount,
    address_line: address.length >= 4 ? address : address ? `${address}, ${draft.city}` : "TBD",
    city: draft.city || "Pune",
    country: "India",
    amenities: draft.amenities,
    available_from: draft.available_from,
    contact_phone: draft.contact_phone,
  };
}

export const IMPORT_AI_SYSTEM = `You extract rental/sale listing details from an Indian (mostly Pune) property owner's WhatsApp message.
Return STRICT JSON only. Never invent facts that are not in the message or clearly visible in photos; use null when unknown.
Amounts are integers in rupees ("25k" = 25000, "1.2L" = 120000). "2 months deposit" = 2 × rent.
Amenities MUST be chosen from: ${AMENITY_OPTIONS.join(", ")}.
Shape:
{
  "title": string (short, e.g. "Semi-furnished 2BHK in Baner"),
  "description": string (clean, friendly rewrite of the message, max 120 words, no phone numbers),
  "mode": "rent"|"sale",
  "property_type": "room"|"studio"|"apartment"|"house"|"pg"|"other",
  "furnishing": "unfurnished"|"semi"|"furnished",
  "bedrooms": number|null,
  "bathrooms": number|null,
  "area_sqft": number|null,
  "price_amount": number|null,
  "deposit_amount": number|null,
  "locality": string|null,
  "address_line": string|null,
  "city": string|null,
  "amenities": string[],
  "available_from": "YYYY-MM-DD"|null
}`;
