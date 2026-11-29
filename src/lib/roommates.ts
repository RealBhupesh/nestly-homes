// Roommate profiles: shared types, option labels and the pure compatibility
// scorer. Safe to import from client or server (no I/O).

export const AGE_RANGES = ["18-21", "22-25", "26-30", "31-35", "36+"] as const;
export const GENDERS = ["male", "female", "non_binary", "prefer_not"] as const;
export const PREFERRED_GENDERS = ["any", "male", "female", "non_binary"] as const;
export const OCCUPATIONS = ["student", "working", "other"] as const;
export const HABITS = ["no", "occasionally", "yes"] as const;
export const FOODS = ["veg", "eggetarian", "non_veg"] as const;
export const PETS = ["has_pets", "ok_with_pets", "no_pets"] as const;
export const SLEEPS = ["early", "late", "flexible"] as const;
export const GUESTS = ["rarely", "sometimes", "often"] as const;

export type Gender = (typeof GENDERS)[number];
export type PreferredGender = (typeof PREFERRED_GENDERS)[number];
export type Habit = (typeof HABITS)[number];
export type Food = (typeof FOODS)[number];
export type Pets = (typeof PETS)[number];
export type Sleep = (typeof SLEEPS)[number];
export type Guests = (typeof GUESTS)[number];

export const LABELS: Record<string, string> = {
  male: "Male",
  female: "Female",
  non_binary: "Non-binary",
  prefer_not: "Prefer not to say",
  any: "Anyone",
  student: "Student",
  working: "Working",
  other: "Other",
  no: "No",
  occasionally: "Occasionally",
  yes: "Yes",
  veg: "Vegetarian",
  eggetarian: "Eggetarian",
  non_veg: "Non-vegetarian",
  has_pets: "Has pets",
  ok_with_pets: "Fine with pets",
  no_pets: "No pets please",
  early: "Early bird",
  late: "Night owl",
  flexible: "Flexible",
  rarely: "Rarely",
  sometimes: "Sometimes",
  often: "Often",
};

export function label(v: string | null | undefined): string {
  return v ? (LABELS[v] ?? v) : "—";
}

/** Public roommate profile (never contains phone/email). */
export interface RoommateProfile {
  user_id: string;
  display_name: string;
  age_range: string | null;
  gender: Gender;
  preferred_gender: PreferredGender;
  city: string;
  preferred_areas: string[];
  budget_min: number | null;
  budget_max: number | null;
  move_in: string | null;
  occupation: string | null;
  college_or_company: string | null;
  smoking: Habit | null;
  drinking: Habit | null;
  food: Food | null;
  pets: Pets | null;
  sleep: Sleep | null;
  cleanliness: number | null;
  guests: Guests | null;
  wfh: boolean | null;
  about: string | null;
  photo_url: string | null;
  is_active: boolean;
  updated_at?: string;
}

export type CompatInput = Pick<
  RoommateProfile,
  | "gender"
  | "preferred_gender"
  | "city"
  | "preferred_areas"
  | "budget_min"
  | "budget_max"
  | "move_in"
  | "smoking"
  | "drinking"
  | "food"
  | "pets"
  | "sleep"
  | "cleanliness"
  | "guests"
>;

export interface Compatibility {
  /** 0–100. 0 when a hard filter fails. */
  score: number;
  /** False when a hard filter (gender preference) rules the pair out. */
  compatible: boolean;
  /** What lines up well. */
  reasons: string[];
  /** Possible friction points. */
  warnings: string[];
}

/** Weights sum to 100. */
export const WEIGHTS = {
  budget: 25,
  area: 20,
  moveIn: 15,
  smoking: 8,
  drinking: 5,
  food: 7,
  pets: 5,
  sleep: 5,
  cleanliness: 6,
  guests: 4,
} as const;

function acceptsGender(pref: PreferredGender, gender: Gender): boolean {
  return pref === "any" || pref === gender;
}

/** Fraction 0..1 of budget compatibility. Unknown budgets get half credit. */
export function budgetFit(
  aMin: number | null,
  aMax: number | null,
  bMin: number | null,
  bMax: number | null,
): number | null {
  if (aMax == null && aMin == null) return null;
  if (bMax == null && bMin == null) return null;
  const a0 = aMin ?? 0;
  const a1 = aMax ?? Math.max(a0, aMin ?? 0) * 1.5;
  const b0 = bMin ?? 0;
  const b1 = bMax ?? Math.max(b0, bMin ?? 0) * 1.5;
  const overlap = Math.min(a1, b1) - Math.max(a0, b0);
  const narrower = Math.max(1000, Math.min(a1 - a0, b1 - b0));
  if (overlap >= 0) return Math.min(1, 0.6 + 0.4 * (overlap / narrower));
  // No overlap: partial credit if the gap is small relative to the budgets.
  const gap = -overlap;
  const scale = Math.max(a1, b1, 1);
  const rel = gap / scale;
  if (rel <= 0.1) return 0.4;
  if (rel <= 0.2) return 0.2;
  return 0;
}

function norm(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

export function areaFit(a: string[], b: string[]): number | null {
  const A = new Set(a.map(norm).filter(Boolean));
  const B = new Set(b.map(norm).filter(Boolean));
  if (!A.size || !B.size) return null;
  let shared = 0;
  for (const x of A) if (B.has(x)) shared++;
  if (!shared) return 0;
  const union = new Set([...A, ...B]).size;
  return 0.7 + 0.3 * (shared / union);
}

export function moveInFit(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const da = Date.parse(a);
  const db = Date.parse(b);
  if (Number.isNaN(da) || Number.isNaN(db)) return null;
  const days = Math.abs(da - db) / 86_400_000;
  if (days <= 14) return 1;
  if (days <= 30) return 0.7;
  if (days <= 60) return 0.4;
  return 0;
}

function habitFit(a: Habit | null, b: Habit | null): number | null {
  if (!a || !b) return null;
  if (a === b) return 1;
  if ((a === "no" && b === "yes") || (a === "yes" && b === "no")) return 0;
  return 0.5;
}

function foodFit(a: Food | null, b: Food | null): number | null {
  if (!a || !b) return null;
  if (a === b) return 1;
  if (a === "eggetarian" || b === "eggetarian") return 0.6;
  return 0.3; // veg vs non-veg
}

function petsFit(a: Pets | null, b: Pets | null): number | null {
  if (!a || !b) return null;
  if ((a === "has_pets" && b === "no_pets") || (a === "no_pets" && b === "has_pets")) return 0;
  return 1;
}

function sleepFit(a: Sleep | null, b: Sleep | null): number | null {
  if (!a || !b) return null;
  if (a === b || a === "flexible" || b === "flexible") return 1;
  return 0.3;
}

function cleanFit(a: number | null, b: number | null): number | null {
  if (a == null || b == null) return null;
  return 1 - Math.min(4, Math.abs(a - b)) / 4;
}

function guestsFit(a: Guests | null, b: Guests | null): number | null {
  if (!a || !b) return null;
  const d = Math.abs(GUESTS.indexOf(a) - GUESTS.indexOf(b));
  return 1 - d / 2;
}

/**
 * Compatibility of two roommate profiles, 0–100, symmetric.
 * Gender preference is a hard filter (both ways). Unknown answers get half
 * credit so incomplete profiles aren't punished or rewarded.
 */
export function roommateCompatibility(a: CompatInput, b: CompatInput): Compatibility {
  const reasons: string[] = [];
  const warnings: string[] = [];

  if (
    !acceptsGender(a.preferred_gender, b.gender) ||
    !acceptsGender(b.preferred_gender, a.gender)
  ) {
    return {
      score: 0,
      compatible: false,
      reasons: [],
      warnings: ["Gender preferences don't match"],
    };
  }

  let total = 0;
  const add = (weight: number, fit: number | null) => {
    total += weight * (fit == null ? 0.5 : fit);
  };

  const sameCity = norm(a.city || "") === norm(b.city || "");
  const budget = budgetFit(a.budget_min, a.budget_max, b.budget_min, b.budget_max);
  add(WEIGHTS.budget, budget);
  if (budget != null && budget >= 0.6) reasons.push("Budgets overlap");
  else if (budget != null && budget < 0.3) warnings.push("Budgets are far apart");

  const area = sameCity ? areaFit(a.preferred_areas, b.preferred_areas) : 0;
  add(WEIGHTS.area, area);
  if (!sameCity) warnings.push("Looking in different cities");
  else if (area != null && area > 0) reasons.push("Same preferred areas");
  else if (area === 0) warnings.push("No shared areas");

  const mi = moveInFit(a.move_in, b.move_in);
  add(WEIGHTS.moveIn, mi);
  if (mi != null && mi >= 0.7) reasons.push("Similar move-in dates");
  else if (mi === 0) warnings.push("Move-in dates are over two months apart");

  const smoking = habitFit(a.smoking, b.smoking);
  add(WEIGHTS.smoking, smoking);
  if (smoking === 1 && a.smoking === "no") reasons.push("Both non-smokers");
  else if (smoking === 0) warnings.push("Different views on smoking");

  const drinking = habitFit(a.drinking, b.drinking);
  add(WEIGHTS.drinking, drinking);
  if (drinking === 0) warnings.push("Different views on drinking");

  const food = foodFit(a.food, b.food);
  add(WEIGHTS.food, food);
  if (food === 1) reasons.push(`Both ${label(a.food).toLowerCase()}`);
  else if (food != null && food < 0.5) warnings.push("Different food habits");

  const pets = petsFit(a.pets, b.pets);
  add(WEIGHTS.pets, pets);
  if (pets === 0) warnings.push("Pet preferences clash");

  const sleep = sleepFit(a.sleep, b.sleep);
  add(WEIGHTS.sleep, sleep);
  if (sleep === 1 && a.sleep === b.sleep && a.sleep !== "flexible")
    reasons.push(`Both ${label(a.sleep).toLowerCase()}s`);
  else if (sleep != null && sleep < 1) warnings.push("Different sleep schedules");

  const clean = cleanFit(a.cleanliness, b.cleanliness);
  add(WEIGHTS.cleanliness, clean);
  if (clean != null && clean >= 0.75) reasons.push("Similar cleanliness standards");
  else if (clean != null && clean <= 0.25) warnings.push("Very different cleanliness standards");

  const guests = guestsFit(a.guests, b.guests);
  add(WEIGHTS.guests, guests);
  if (guests === 0) warnings.push("Different comfort with guests");

  return {
    score: Math.max(0, Math.min(100, Math.round(total))),
    compatible: true,
    reasons,
    warnings,
  };
}
