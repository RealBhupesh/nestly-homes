// Pricing + billing details for paid features (featured-listing boosts).
//
// Client-safe: no secrets, no process.env. The server ALWAYS derives the amount
// from BOOST_PLANS by planId — the browser never sends a price.
//
// TODO(owner): every number and detail in this file is a PLACEHOLDER. Confirm
// prices, GST treatment and your billing entity with your CA before launch.

export interface BoostPlan {
  id: string;
  label: string;
  days: number;
  /** Amount charged, in paise (₹1 = 100 paise). */
  amountPaise: number;
  blurb: string;
}

export const BOOST_PLANS: readonly BoostPlan[] = [
  {
    id: "boost_7d",
    label: "7-day boost",
    days: 7,
    amountPaise: 199_00, // TODO(owner): placeholder price ₹199
    blurb: "Featured placement for a week. Good for a quick fill.",
  },
  {
    id: "boost_30d",
    label: "30-day boost",
    days: 30,
    amountPaise: 599_00, // TODO(owner): placeholder price ₹599
    blurb: "Featured placement for a month at a lower daily cost.",
  },
] as const;

export const BOOST_PLAN_IDS = BOOST_PLANS.map((p) => p.id) as [string, ...string[]];

export function getBoostPlan(id: string): BoostPlan | undefined {
  return BOOST_PLANS.find((p) => p.id === id);
}

/**
 * Whether listed prices already include GST.
 * TODO(owner): confirm with your CA. If you are GST-registered and prices
 * should be exclusive, change the amounts above to include tax before charging.
 */
export const PRICES_INCLUDE_GST = true;

/** Business details printed on payment receipts. */
export const BILLING = {
  /** TODO(owner): registered legal name. */
  legalName: "Nestly (legal entity name to be confirmed)",
  /** TODO(owner): registered billing address. */
  address: "Pune, Maharashtra, India",
  /** TODO(owner): your 15-character GSTIN, or null if not GST-registered. */
  gstin: null as string | null,
  /** TODO(owner): confirm the SAC with your CA (998365 = sale of internet advertising space). */
  sac: "998365",
  /** State of supply for GST (used only when a GSTIN is set). */
  placeOfSupply: "Maharashtra (27)",
  supportEmail: "support@nestly.app", // TODO(owner): replace with a monitored inbox
} as const;

const inrFmt = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

export function formatPaise(paise: number): string {
  return inrFmt.format(Math.round(paise) / 100);
}

export function formatInr(rupees: number): string {
  return inrFmt.format(rupees);
}
