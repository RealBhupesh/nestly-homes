// Pure, dependency-free scam heuristics tuned for Indian rental scams.
// Safe to import from client or server. Never blocks on a single weak signal:
// `block` is reserved for extreme combinations (pay-before-visit + link, etc.).

export interface MessageRisk {
  score: number;
  reasons: string[];
  block: boolean;
}

export interface ListingRiskInput {
  title: string;
  description: string;
  price: number;
  deposit?: number | null;
  medianPrice?: number | null;
  phoneInText?: boolean;
}

export interface ListingRisk {
  score: number;
  reasons: string[];
}

const ADVANCE_RE =
  /\b(token(\s+amount)?|advance|booking\s+amount|security\s+deposit|deposit|pay(ment)?\s+first|registration\s+fee|refundable\s+amount)\b/i;
const BEFORE_VISIT_RE =
  /\b(before\s+(the\s+)?(visit|viewing|seeing|site\s+visit)|without\s+(a\s+)?visit|to\s+(book|block|reserve|hold)\s+(the\s+)?(flat|room|property|house|apartment)|first\s+pay|pay\s+(now|today|first|immediately)|send\s+(the\s+)?(money|amount|token|advance)|transfer\s+(the\s+)?(money|amount|token|advance))\b/i;
const PAYMENT_APP_RE =
  /\b(upi|paytm|g\s?pay|google\s?pay|phone\s?pe|phonepe|bhim|qr\s?code|scan\s+(the\s+)?qr|@ok(axis|hdfcbank|icici|sbi)|@ybl|@paytm|@upi|account\s+number|ifsc|neft|imps)\b/i;
const UPI_ID_RE = /\b[\w.-]{2,}@(ok\w+|ybl|paytm|upi|ibl|axl|apl|axisbank|icici|hdfcbank|sbi)\b/i;
const ABSENT_OWNER_RE =
  /\b(army|military|defen[cs]e\s+(service|personnel)|navy|air\s*force|posted\s+(at|in|to)|transferred|abroad|out\s+of\s+(india|station|country)|in\s+(dubai|usa|us|uk|canada|gulf|singapore))\b/i;
const COURIER_RE =
  /\b(courier|keys?\s+(will\s+be\s+)?(sent|delivered|posted|couriered)|send\s+(you\s+)?(the\s+)?keys?|blue\s?dart|dtdc|india\s+post)\b/i;
const OFF_PLATFORM_RE =
  /\b(whats\s?app|wa\.me|telegram|signal|call\s+me|text\s+me|message\s+me\s+on|contact\s+me\s+(on|at)|ping\s+me)\b/i;
const PHONE_RE = /(?:\+?91[\s-]?)?(?<![\d])[6-9]\d{2}[\s-]?\d{3}[\s-]?\d{4}(?![\d])/;
const SHORTENER_RE =
  /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|ow\.ly|tiny\.cc|shorturl\.at|rebrand\.ly|t\.ly|s\.id|buff\.ly)\/\S+/i;
const LINK_RE = /\bhttps?:\/\/\S+|\bwww\.\S+/i;
const URGENCY_RE =
  /\b(urgent(ly)?|many\s+(people|others)\s+(are\s+)?interested|today\s+only|last\s+chance|first\s+come|limited\s+time|immediately)\b/i;

export function textHasPhone(text: string): boolean {
  return PHONE_RE.test(text);
}

/**
 * Score a chat message. Intended for early messages in a conversation, where
 * payment pressure and off-platform pushes are the strongest scam signals.
 */
export function assessMessageRisk(body: string): MessageRisk {
  const text = (body ?? "").slice(0, 5000);
  const reasons: string[] = [];
  let score = 0;

  const asksAdvance = ADVANCE_RE.test(text);
  const beforeVisit = BEFORE_VISIT_RE.test(text);
  const paymentApp = PAYMENT_APP_RE.test(text) || UPI_ID_RE.test(text);
  const shortener = SHORTENER_RE.test(text);
  const link = LINK_RE.test(text);

  const payBeforeVisit = asksAdvance && (beforeVisit || paymentApp);
  if (payBeforeVisit) {
    score += 45;
    reasons.push("Asks for a token, advance or deposit before a visit");
  } else if (asksAdvance && /\b(pay|send|transfer)\b/i.test(text)) {
    score += 20;
    reasons.push("Mentions paying a token, advance or deposit");
  }
  if (paymentApp) {
    score += 25;
    reasons.push("Requests payment via UPI / Paytm / GPay / QR / bank transfer");
  }
  if (ABSENT_OWNER_RE.test(text) && COURIER_RE.test(text)) {
    score += 40;
    reasons.push('"Owner is away (army/abroad), keys by courier" story');
  } else if (COURIER_RE.test(text)) {
    score += 15;
    reasons.push("Offers to courier keys instead of an in-person handover");
  }
  if (OFF_PLATFORM_RE.test(text) || PHONE_RE.test(text)) {
    score += 15;
    reasons.push("Pushes the chat off Nestly (WhatsApp / phone number)");
  }
  if (shortener) {
    score += 25;
    reasons.push("Contains a shortened link");
  } else if (link) {
    score += 10;
    reasons.push("Contains an external link");
  }
  if (URGENCY_RE.test(text) && (asksAdvance || paymentApp)) {
    score += 10;
    reasons.push("Uses urgency to push for payment");
  }

  score = Math.min(100, score);
  const block =
    (payBeforeVisit && (shortener || link)) ||
    (paymentApp && shortener) ||
    (payBeforeVisit && paymentApp && ABSENT_OWNER_RE.test(text) && COURIER_RE.test(text));

  return { score, reasons, block };
}

/** Score a listing's text and price. medianPrice: median of comparable published listings. */
export function assessListingRisk(input: ListingRiskInput): ListingRisk {
  const reasons: string[] = [];
  let score = 0;
  const text = `${input.title ?? ""}\n${input.description ?? ""}`.slice(0, 20000);

  const phone = input.phoneInText ?? PHONE_RE.test(text);
  if (phone) {
    score += 15;
    reasons.push("Phone number in listing text (pushes contact off-platform)");
  }
  if (OFF_PLATFORM_RE.test(text)) {
    score += 10;
    reasons.push("Asks renters to contact via WhatsApp / phone");
  }
  if (PAYMENT_APP_RE.test(text) || UPI_ID_RE.test(text)) {
    score += 30;
    reasons.push("Mentions UPI / Paytm / GPay / bank payment in the listing");
  }
  if (ADVANCE_RE.test(text) && BEFORE_VISIT_RE.test(text)) {
    score += 35;
    reasons.push("Asks for token / advance before a visit");
  }
  if (ABSENT_OWNER_RE.test(text) && COURIER_RE.test(text)) {
    score += 35;
    reasons.push('"Owner away, keys by courier" story');
  }
  if (SHORTENER_RE.test(text)) {
    score += 20;
    reasons.push("Contains a shortened link");
  }

  const price = Number(input.price);
  const median = input.medianPrice != null ? Number(input.medianPrice) : null;
  if (median && median > 0 && price > 0 && price < median * 0.6) {
    const pct = Math.round((1 - price / median) * 100);
    score += 30;
    reasons.push(`Price is ${pct}% below the area median for similar homes`);
  }
  if (input.deposit != null && price > 0 && Number(input.deposit) > price * 12) {
    score += 10;
    reasons.push("Deposit is unusually high (more than 12 months' rent)");
  }

  return { score: Math.min(100, score), reasons };
}
