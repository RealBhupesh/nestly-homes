// Split-rent groups: pure helpers shared by client and server.

export const MAX_GROUP_MEMBERS = 5;
export const INVITE_TTL_DAYS = 7;

export interface SplitMember {
  userId: string;
  /** Percentage share (0–100). null = "split the rest equally". */
  sharePct: number | null;
}

export interface SplitLine {
  userId: string;
  pct: number;
  amount: number;
}

/**
 * Split `total` (whole rupees) between members.
 * - Members with a share_pct get that percentage; members without one split
 *   whatever percentage is left equally.
 * - If explicit shares add up to more than 100 (or nothing is left for the
 *   unset members), all shares are scaled proportionally to 100.
 * - Amounts are whole rupees and always add up exactly to `total`
 *   (largest-remainder rounding).
 */
export function splitRent(total: number, members: SplitMember[]): SplitLine[] {
  if (!members.length) return [];
  const safeTotal = Math.max(0, Math.round(total || 0));
  const explicit = members.filter((m) => m.sharePct != null && m.sharePct >= 0);
  const unset = members.filter((m) => m.sharePct == null || m.sharePct < 0);
  const explicitSum = explicit.reduce((s, m) => s + (m.sharePct as number), 0);

  let pcts: number[];
  if (unset.length && explicitSum < 100) {
    const each = (100 - explicitSum) / unset.length;
    pcts = members.map((m) => (m.sharePct != null && m.sharePct >= 0 ? m.sharePct : each));
  } else {
    const raw = members.map((m) => (m.sharePct != null && m.sharePct >= 0 ? m.sharePct : 0));
    const sum = raw.reduce((s, v) => s + v, 0);
    pcts = sum > 0 ? raw.map((v) => (v / sum) * 100) : members.map(() => 100 / members.length);
  }

  const exact = pcts.map((p) => (safeTotal * p) / 100);
  const floors = exact.map((v) => Math.floor(v));
  let remainder = safeTotal - floors.reduce((s, v) => s + v, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floors[i] += 1;
    remainder -= 1;
  }
  return members.map((m, i) => ({
    userId: m.userId,
    pct: Math.round(pcts[i] * 100) / 100,
    amount: floors[i],
  }));
}

/** Net score and counts for a shortlist item's votes. */
export function tallyVotes(votes: Array<{ vote: number }>) {
  let up = 0;
  let down = 0;
  for (const v of votes) {
    if (v.vote > 0) up++;
    else if (v.vote < 0) down++;
  }
  return { up, down, score: up - down };
}

/** Message the group leader sends to an owner on behalf of the group. */
export function groupIntroMessage(opts: {
  groupName: string;
  firstNames: string[];
  listingTitle: string | null;
}): string {
  const names = opts.firstNames.filter(Boolean);
  const list =
    names.length <= 1
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const about = opts.listingTitle ? ` in “${opts.listingTitle}”` : " in your place";
  return (
    `Hi! We're a group of ${names.length} (${list}) looking to rent together` +
    `${about}. We're coordinating as “${opts.groupName}” on Nestly. ` +
    `Is it still available, and could we arrange a visit?`
  );
}
