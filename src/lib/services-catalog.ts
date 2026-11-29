// Catalog of move-in services offered as lead flows (client-safe).
// Nothing here is a live integration: a request is stored in
// public.service_requests and emailed to the team (SERVICES_NOTIFY_EMAIL).
// When a partner URL env var is set, the page also shows an outbound
// "Book with our partner" link.

export const SERVICE_IDS = [
  "movers",
  "cleaning",
  "furniture_rental",
  "deposit_protection",
  "agreement_registration",
  "police_verification",
] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];

export const SERVICE_REQUEST_STATUSES = ["new", "contacted", "fulfilled", "cancelled"] as const;
export type ServiceRequestStatus = (typeof SERVICE_REQUEST_STATUSES)[number];

export interface ServiceDef {
  id: ServiceId;
  title: string;
  summary: string;
  /** Server env var holding an optional partner booking URL. */
  partnerEnv: string | null;
  /** "waitlist" = not offered yet, the form only joins a list. */
  mode: "request" | "waitlist";
  /** Extra free-text prompt shown in the form. */
  detailsPrompt: string;
  /** Show a date field. */
  wantsDate: boolean;
  /** Optional internal link with related self-serve help. */
  internalLink?: { to: string; label: string };
}

export const SERVICES: readonly ServiceDef[] = [
  {
    id: "movers",
    title: "Packers & movers",
    summary: "Get a quote for packing, moving and unpacking within Pune or between cities.",
    partnerEnv: "SERVICE_MOVERS_URL",
    mode: "request",
    detailsPrompt: "Moving from → to, home size (e.g. 2BHK), anything fragile or bulky",
    wantsDate: true,
  },
  {
    id: "cleaning",
    title: "Deep cleaning",
    summary: "Move-in or move-out deep cleaning, including kitchen and bathrooms.",
    partnerEnv: "SERVICE_CLEANING_URL",
    mode: "request",
    detailsPrompt: "Home size, furnished or empty, any specific areas",
    wantsDate: true,
  },
  {
    id: "furniture_rental",
    title: "Furniture & appliance rental",
    summary: "Rent a bed, sofa, fridge or washing machine instead of buying.",
    partnerEnv: "SERVICE_FURNITURE_URL",
    mode: "request",
    detailsPrompt: "What you need and for how many months",
    wantsDate: true,
  },
  {
    id: "deposit_protection",
    title: "Deposit protection",
    summary:
      "Hold your security deposit in escrow with a regulated partner, released on agreed terms. Not available yet: join the waitlist and we'll tell you when it launches.",
    partnerEnv: null,
    mode: "waitlist",
    detailsPrompt: "Approximate deposit amount and when you're moving in (optional)",
    wantsDate: false,
  },
  {
    id: "agreement_registration",
    title: "Rental agreement registration help",
    summary:
      "Help drafting and registering a leave & licence agreement (in Maharashtra this is done online with Aadhaar-based e-registration).",
    partnerEnv: "SERVICE_AGREEMENT_URL",
    mode: "request",
    detailsPrompt: "Rent, deposit, tenure, and whether landlord and tenant are in Pune",
    wantsDate: true,
  },
  {
    id: "police_verification",
    title: "Tenant police verification help",
    summary:
      "Guidance on submitting tenant information to the local police, as many cities require landlords to do.",
    partnerEnv: "SERVICE_POLICE_VERIFICATION_URL",
    mode: "request",
    detailsPrompt: "Are you the landlord or tenant? Which police station area?",
    wantsDate: false,
    internalLink: { to: "/dashboard/tenant-verification", label: "Start tenant verification" },
  },
] as const;

export function getService(id: string): ServiceDef | undefined {
  return SERVICES.find((s) => s.id === id);
}
