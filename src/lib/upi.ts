// UPI deep links (NPCI "upi://pay" URI scheme). Nestly never holds funds: the
// link opens the tenant's UPI app to pay the landlord's VPA directly.

/** Loose VPA check: handle@psp, e.g. "ravi.k@okhdfcbank". */
export const VPA_REGEX = /^[a-zA-Z0-9._-]{1,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

export function isValidVpa(vpa: string): boolean {
  return VPA_REGEX.test(vpa.trim());
}

/** RFC 3986 encoding (encodeURIComponent leaves !'()* alone; UPI apps choke on some of them). */
function enc(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export interface UpiLinkInput {
  /** Payee VPA (UPI ID). */
  vpa: string;
  /** Payee name. */
  name: string;
  /** Amount in rupees. */
  amount: number;
  /** Transaction note (max 80 chars is safe across apps). */
  note?: string;
}

export function formatUpiAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Amount must be positive");
  return (Math.round(amount * 100) / 100).toFixed(2);
}

export function buildUpiLink(input: UpiLinkInput): string {
  const vpa = input.vpa.trim();
  if (!isValidVpa(vpa)) throw new Error("Invalid UPI ID");
  const parts = [
    `pa=${enc(vpa)}`,
    `pn=${enc(input.name.trim().slice(0, 50) || "Landlord")}`,
    `am=${formatUpiAmount(input.amount)}`,
    `cu=INR`,
  ];
  const note = input.note?.trim().slice(0, 80);
  if (note) parts.push(`tn=${enc(note)}`);
  return `upi://pay?${parts.join("&")}`;
}

/** Rent note like "Rent 2026-11 Flat 302 Baner". */
export function rentNote(period: string, place?: string | null): string {
  return `Rent ${period}${place ? ` ${place}` : ""}`.slice(0, 80);
}
