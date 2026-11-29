import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { adminDb, isMissingRelation, UNAVAILABLE, type Unavailable } from "@/lib/supply-db";

// Owner referral program.
//   referral_codes: one code per user.
//   referrals: referred user → referrer; pending → qualified (DB trigger when
//   the referred user publishes their first listing) → rewarded.
//   Reward: every 3 qualified referrals = one 7-day featured boost
//   (row in public.featured_boosts, source 'referral', owned by MONEY).

export const REFERRALS_PER_REWARD = 3;
export const REFERRAL_BOOST_DAYS = 7;
/** Referral codes only attach to accounts created within this many days. */
const ATTACH_MAX_ACCOUNT_AGE_DAYS = 14;

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

function randomCode(len = 7): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export interface ReferralOverview {
  code: string;
  referred: number;
  pending: number;
  qualified: number;
  rewarded: number;
  /** Qualified referrals not yet spent on a reward. */
  progress: number;
  canClaim: boolean;
  referrals: Array<{
    id: string;
    status: "pending" | "qualified" | "rewarded";
    created_at: string;
  }>;
  listings: Array<{ id: string; title: string }>;
  boosts: Array<{ id: string; listing_id: string; starts_at: string; ends_at: string }>;
  boostsAvailable: boolean;
}

async function getOrCreateCode(
  db: Awaited<ReturnType<typeof adminDb>>,
  userId: string,
): Promise<string | Unavailable> {
  const existing = await db
    .from("referral_codes")
    .select("code")
    .eq("user_id", userId)
    .maybeSingle();
  if (existing.error) {
    if (isMissingRelation(existing.error)) return UNAVAILABLE;
    throw new Error("Could not load your referral code.");
  }
  if (existing.data) return (existing.data as { code: string }).code;
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    const ins = await db
      .from("referral_codes")
      .insert({ user_id: userId, code })
      .select("code")
      .single();
    if (!ins.error) return (ins.data as { code: string }).code;
    if (ins.error.code === "23505") {
      // Either the code collided or a concurrent request created ours.
      const again = await db
        .from("referral_codes")
        .select("code")
        .eq("user_id", userId)
        .maybeSingle();
      if (again.data) return (again.data as { code: string }).code;
      continue;
    }
    if (isMissingRelation(ins.error)) return UNAVAILABLE;
    throw new Error("Could not create your referral code.");
  }
  throw new Error("Could not create your referral code. Please try again.");
}

export const getMyReferrals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReferralOverview | Unavailable> => {
    const db = await adminDb();
    const code = await getOrCreateCode(db, context.userId);
    if (typeof code !== "string") return code;

    const [refs, listings, boosts] = await Promise.all([
      db
        .from("referrals")
        .select("id,status,created_at")
        .eq("referrer_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(200),
      db
        .from("listings")
        .select("id,title")
        .eq("owner_id", context.userId)
        .eq("status", "published")
        .order("updated_at", { ascending: false })
        .limit(100),
      db
        .from("featured_boosts")
        .select("id,listing_id,starts_at,ends_at")
        .eq("user_id", context.userId)
        .eq("source", "referral")
        .order("starts_at", { ascending: false })
        .limit(20),
    ]);
    if (refs.error) {
      if (isMissingRelation(refs.error)) return UNAVAILABLE;
      throw new Error("Could not load referrals.");
    }
    const rows = (refs.data ?? []) as ReferralOverview["referrals"];
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    const qualified = count("qualified");
    return {
      code,
      referred: rows.length,
      pending: count("pending"),
      qualified,
      rewarded: count("rewarded"),
      progress: qualified,
      canClaim: qualified >= REFERRALS_PER_REWARD,
      referrals: rows,
      listings: (listings.data ?? []) as ReferralOverview["listings"],
      boosts: boosts.error ? [] : ((boosts.data ?? []) as ReferralOverview["boosts"]),
      boostsAvailable: !boosts.error,
    };
  });

/**
 * Attach a referral code to the signed-in (newly signed-up) user.
 * Call once after sign-up with the code captured from `/auth?ref=CODE`.
 * Never throws for business-rule failures: returns { ok:false, reason }.
 */
export const attachReferral = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        code: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{4,16}$/, "Invalid code"),
      })
      .parse(input),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: true } | { ok: false; reason: string } | Unavailable> => {
      const { enforceRateLimit } = await import("@/lib/rate-limit");
      await enforceRateLimit(`referral:attach:${context.userId}`, 10, 3600);
      const db = await adminDb();

      const codeRow = await db
        .from("referral_codes")
        .select("user_id, code")
        .eq("code", data.code)
        .maybeSingle();
      if (codeRow.error) {
        if (isMissingRelation(codeRow.error)) return UNAVAILABLE;
        return { ok: false, reason: "Could not check that code." };
      }
      const referrerId = (codeRow.data as { user_id: string } | null)?.user_id;
      if (!referrerId) return { ok: false, reason: "That referral code doesn't exist." };
      if (referrerId === context.userId)
        return { ok: false, reason: "You can't use your own code." };

      // Only new accounts, and only before their first published listing.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: u } = await supabaseAdmin.auth.admin.getUserById(context.userId);
      const createdAt = u?.user?.created_at ? new Date(u.user.created_at).getTime() : 0;
      if (!createdAt || Date.now() - createdAt > ATTACH_MAX_ACCOUNT_AGE_DAYS * 86_400_000) {
        return { ok: false, reason: "Referral codes only apply to new accounts." };
      }
      const published = await db
        .from("listings")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", context.userId)
        .eq("status", "published");
      if ((published.count ?? 0) > 0) {
        return {
          ok: false,
          reason: "Referral codes only apply before your first listing goes live.",
        };
      }

      const ins = await db.from("referrals").insert({
        code: data.code,
        referrer_id: referrerId,
        referred_user_id: context.userId,
        status: "pending",
      });
      if (ins.error) {
        if (ins.error.code === "23505")
          return { ok: false, reason: "You've already used a referral code." };
        if (isMissingRelation(ins.error)) return UNAVAILABLE;
        console.error("[referrals] attach failed:", ins.error.message);
        return { ok: false, reason: "Could not apply the referral code." };
      }
      return { ok: true };
    },
  );

/** Spend 3 qualified referrals on a 7-day featured boost for one of my published listings. */
export const claimReferralReward = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ listingId: z.string().uuid() }).parse(input))
  .handler(
    async ({ data, context }): Promise<{ boostId: string; endsAt: string } | Unavailable> => {
      const { enforceRateLimit } = await import("@/lib/rate-limit");
      await enforceRateLimit(`referral:claim:${context.userId}`, 10, 3600);
      const db = await adminDb();
      const { data: boostId, error } = await db.rpc("claim_referral_reward", {
        _user_id: context.userId,
        _listing_id: data.listingId,
      });
      if (error) {
        if (isMissingRelation(error)) return UNAVAILABLE;
        // P0001 = our own friendly RAISE EXCEPTION messages.
        if (error.code === "P0001" && error.message) throw new Error(error.message);
        console.error("[referrals] claim failed:", error.message);
        throw new Error("Could not claim the boost. Please try again.");
      }
      // Feature it right away (MONEY's boosts-expire cron also reconciles this).
      await db.from("listings").update({ is_featured: true }).eq("id", data.listingId);
      return {
        boostId: String(boostId),
        endsAt: new Date(Date.now() + REFERRAL_BOOST_DAYS * 86_400_000).toISOString(),
      };
    },
  );
