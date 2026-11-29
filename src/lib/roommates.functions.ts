import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { friendlyDbError, isMissingSchema, MESSAGE_RISK_FLAG_THRESHOLD } from "@/lib/renter-db";
import {
  AGE_RANGES,
  FOODS,
  GENDERS,
  GUESTS,
  HABITS,
  OCCUPATIONS,
  PETS,
  PREFERRED_GENDERS,
  SLEEPS,
  roommateCompatibility,
  type Compatibility,
  type RoommateProfile,
} from "@/lib/roommates";

// Roommate matching: profiles, like/pass, mutual-like matches and a private
// chat per match. Matches are created by a DB trigger on mutual likes.

const PROFILE_COLS =
  "user_id, display_name, age_range, gender, preferred_gender, city, preferred_areas, budget_min, budget_max, move_in, occupation, college_or_company, smoking, drinking, food, pets, sleep, cleanliness, guests, wfh, about, photo_url, is_active, updated_at";

export interface RoommateMatch {
  id: string;
  other: RoommateProfile | null;
  other_id: string;
  created_at: string;
  last_message_at: string | null;
  compatibility: Compatibility | null;
}

export interface RoommateMessage {
  id: string;
  match_id: string;
  sender_id: string;
  body: string;
  risk_reasons: string[] | null;
  created_at: string;
}

type Unavailable = { unavailable: true };

function loose(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/* ---------------- Profile ---------------- */

export const getMyRoommateProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<Unavailable | { unavailable: false; profile: RoommateProfile | null }> => {
      const db = loose(context.supabase);
      const { data, error } = await db
        .from("roommate_profiles")
        .select(PROFILE_COLS)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (error) {
        if (isMissingSchema(error)) return { unavailable: true };
        throw friendlyDbError(error, "Could not load your roommate profile.");
      }
      return { unavailable: false, profile: (data as RoommateProfile | null) ?? null };
    },
  );

const optEnum = <T extends readonly [string, ...string[]]>(vals: T) =>
  z.enum(vals).nullable().optional();

const profileSchema = z
  .object({
    display_name: z.string().trim().min(1).max(60),
    age_range: optEnum(AGE_RANGES),
    gender: z.enum(GENDERS),
    preferred_gender: z.enum(PREFERRED_GENDERS),
    city: z.string().trim().min(1).max(80),
    preferred_areas: z.array(z.string().trim().min(1).max(60)).max(10),
    budget_min: z.number().int().min(0).max(10_000_000).nullable().optional(),
    budget_max: z.number().int().min(0).max(10_000_000).nullable().optional(),
    move_in: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    occupation: optEnum(OCCUPATIONS),
    college_or_company: z.string().trim().max(120).nullable().optional(),
    smoking: optEnum(HABITS),
    drinking: optEnum(HABITS),
    food: optEnum(FOODS),
    pets: optEnum(PETS),
    sleep: optEnum(SLEEPS),
    cleanliness: z.number().int().min(1).max(5).nullable().optional(),
    guests: optEnum(GUESTS),
    wfh: z.boolean().nullable().optional(),
    about: z.string().trim().max(1000).nullable().optional(),
    photo_url: z
      .string()
      .trim()
      .max(2000)
      .regex(/^https:\/\//, "Photo must be an https:// link")
      .nullable()
      .optional()
      .or(z.literal("")),
    is_active: z.boolean().default(true),
  })
  .refine((p) => p.budget_min == null || p.budget_max == null || p.budget_min <= p.budget_max, {
    message: "Minimum budget can't be above the maximum.",
    path: ["budget_min"],
  });

export type RoommateProfileInput = z.input<typeof profileSchema>;

export const saveRoommateProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => profileSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `rm-profile:${context.userId}`,
      30,
      3600,
      "Too many profile updates. Please try again later.",
    );
    // Contact details never belong in a public profile.
    const { textHasPhone } = await import("@/lib/scam-rules");
    const free = `${data.about ?? ""} ${data.college_or_company ?? ""} ${data.display_name}`;
    if (textHasPhone(free) || /\S+@\S+\.\S+/.test(free)) {
      throw new Error(
        "Please keep phone numbers and emails out of your profile — you can share them in chat after you match.",
      );
    }
    let photo = data.photo_url || null;
    if (!photo) {
      const { data: p } = await context.supabase
        .from("profiles")
        .select("avatar_url")
        .eq("id", context.userId)
        .maybeSingle();
      photo = (p as { avatar_url?: string | null } | null)?.avatar_url ?? null;
    }
    const row = {
      user_id: context.userId,
      display_name: data.display_name,
      age_range: data.age_range ?? null,
      gender: data.gender,
      preferred_gender: data.preferred_gender,
      city: data.city,
      preferred_areas: [...new Set(data.preferred_areas.map((a) => a.trim()))].slice(0, 10),
      budget_min: data.budget_min ?? null,
      budget_max: data.budget_max ?? null,
      move_in: data.move_in ?? null,
      occupation: data.occupation ?? null,
      college_or_company: data.college_or_company?.trim() || null,
      smoking: data.smoking ?? null,
      drinking: data.drinking ?? null,
      food: data.food ?? null,
      pets: data.pets ?? null,
      sleep: data.sleep ?? null,
      cleanliness: data.cleanliness ?? null,
      guests: data.guests ?? null,
      wfh: data.wfh ?? null,
      about: data.about?.trim() || null,
      photo_url: photo,
      is_active: data.is_active,
    };
    const { data: saved, error } = await loose(context.supabase)
      .from("roommate_profiles")
      .upsert(row, { onConflict: "user_id" })
      .select(PROFILE_COLS)
      .single();
    if (error) throw friendlyDbError(error, "Could not save your profile.");
    return saved as RoommateProfile;
  });

/* ---------------- Feed ---------------- */

export type RoommateFeedResult =
  | Unavailable
  | { unavailable: false; needsProfile: true }
  | {
      unavailable: false;
      needsProfile: false;
      items: Array<{ profile: RoommateProfile; compatibility: Compatibility }>;
    };

export const listRoommateFeed = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RoommateFeedResult> => {
    const db = loose(context.supabase);
    const mine = await db
      .from("roommate_profiles")
      .select(PROFILE_COLS)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (mine.error) {
      if (isMissingSchema(mine.error)) return { unavailable: true };
      throw friendlyDbError(mine.error, "Could not load roommates.");
    }
    const me = mine.data as RoommateProfile | null;
    if (!me) return { unavailable: false, needsProfile: true };

    const [{ data: seen }, { data: others, error }] = await Promise.all([
      db.from("roommate_likes").select("to_user").eq("from_user", context.userId).limit(2000),
      db
        .from("roommate_profiles")
        .select(PROFILE_COLS)
        .eq("is_active", true)
        .neq("user_id", context.userId)
        .order("updated_at", { ascending: false })
        .limit(300),
    ]);
    if (error) throw friendlyDbError(error, "Could not load roommates.");
    const skip = new Set(((seen ?? []) as Array<{ to_user: string }>).map((r) => r.to_user));
    const items = ((others ?? []) as RoommateProfile[])
      .filter((p) => !skip.has(p.user_id))
      .map((profile) => ({ profile, compatibility: roommateCompatibility(me, profile) }))
      .filter((x) => x.compatibility.compatible)
      .sort((a, b) => b.compatibility.score - a.compatibility.score)
      .slice(0, 60);
    return { unavailable: false, needsProfile: false, items };
  });

export const reactToRoommate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ toUser: z.string().uuid(), like: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    if (data.toUser === context.userId) throw new Error("That's you!");
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `rm-like:${context.userId}`,
      200,
      3600,
      "You're swiping very fast. Take a short break and try again.",
    );
    const db = loose(context.supabase);
    const { error } = await db
      .from("roommate_likes")
      .upsert(
        { from_user: context.userId, to_user: data.toUser, liked: data.like },
        { onConflict: "from_user,to_user" },
      );
    if (error) throw friendlyDbError(error, "Could not save that.");
    if (!data.like) return { matched: false as const, matchId: null };

    const [a, b] = [context.userId, data.toUser].sort();
    const { data: match } = await db
      .from("roommate_matches")
      .select("id, created_at")
      .eq("user_a", a)
      .eq("user_b", b)
      .maybeSingle();
    if (!match) return { matched: false as const, matchId: null };

    const m = match as { id: string; created_at: string };
    // Only notify on a brand-new match.
    if (Date.now() - new Date(m.created_at).getTime() < 60_000) {
      const admin = await adminDb();
      const { data: names } = await admin
        .from("roommate_profiles")
        .select("user_id, display_name")
        .in("user_id", [a, b]);
      const nameOf = (id: string) =>
        ((names ?? []) as Array<{ user_id: string; display_name: string }>).find(
          (n) => n.user_id === id,
        )?.display_name ?? "Someone";
      const { notifyRenterEvent } = await import("@/lib/renter-notify.server");
      await notifyRenterEvent({
        userId: data.toUser,
        kind: "roommate_match",
        title: "You have a new roommate match",
        body: `You and ${nameOf(context.userId)} both liked each other. Say hi!`,
        path: "/dashboard/roommates",
      });
    }
    return { matched: true as const, matchId: m.id };
  });

/* ---------------- Matches + chat ---------------- */

export const listRoommateMatches = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<Unavailable | { unavailable: false; matches: RoommateMatch[] }> => {
      const db = loose(context.supabase);
      const { data, error } = await db
        .from("roommate_matches")
        .select("id, user_a, user_b, created_at, last_message_at")
        .or(`user_a.eq.${context.userId},user_b.eq.${context.userId}`)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) {
        if (isMissingSchema(error)) return { unavailable: true };
        throw friendlyDbError(error, "Could not load matches.");
      }
      const rows = (data ?? []) as Array<{
        id: string;
        user_a: string;
        user_b: string;
        created_at: string;
        last_message_at: string | null;
      }>;
      const otherIds = rows.map((r) => (r.user_a === context.userId ? r.user_b : r.user_a));
      // Matched users can see each other even if one paused their profile.
      const admin = await adminDb();
      const [{ data: profs }, { data: mine }] = await Promise.all([
        otherIds.length
          ? admin.from("roommate_profiles").select(PROFILE_COLS).in("user_id", otherIds)
          : Promise.resolve({ data: [] as RoommateProfile[] }),
        db
          .from("roommate_profiles")
          .select(PROFILE_COLS)
          .eq("user_id", context.userId)
          .maybeSingle(),
      ]);
      const me = mine as RoommateProfile | null;
      const byId = new Map(((profs ?? []) as RoommateProfile[]).map((p) => [p.user_id, p]));
      const matches = rows
        .map((r, i) => {
          const other = byId.get(otherIds[i]) ?? null;
          return {
            id: r.id,
            other_id: otherIds[i],
            other,
            created_at: r.created_at,
            last_message_at: r.last_message_at,
            compatibility: me && other ? roommateCompatibility(me, other) : null,
          };
        })
        .sort((x, y) =>
          (y.last_message_at ?? y.created_at).localeCompare(x.last_message_at ?? x.created_at),
        );
      return { unavailable: false, matches };
    },
  );

export const listRoommateMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { matchId: string }) => ({
    matchId: z.string().uuid().parse(input.matchId),
  }))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await loose(context.supabase)
      .from("roommate_messages")
      .select("id, match_id, sender_id, body, risk_reasons, created_at")
      .eq("match_id", data.matchId)
      .order("created_at", { ascending: true })
      .limit(500);
    if (error) throw friendlyDbError(error, "Could not load messages.");
    return (rows ?? []) as RoommateMessage[];
  });

export const sendRoommateMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ matchId: z.string().uuid(), body: z.string().trim().min(1).max(4000) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `rm-msg:${context.userId}`,
      30,
      60,
      "You're sending messages too quickly. Please slow down.",
    );
    const { assessMessageRisk } = await import("@/lib/scam-rules");
    const risk = assessMessageRisk(data.body);
    if (risk.block) {
      throw new Error(
        "For your safety this message wasn't sent: it looks like a payment request or a push to move off Nestly.",
      );
    }
    const { data: row, error } = await loose(context.supabase)
      .from("roommate_messages")
      .insert({ match_id: data.matchId, sender_id: context.userId, body: data.body })
      .select("id, match_id, sender_id, body, risk_reasons, created_at")
      .single();
    if (error) throw friendlyDbError(error, "Could not send the message.");
    const saved = row as RoommateMessage;
    if (risk.score >= MESSAGE_RISK_FLAG_THRESHOLD && risk.reasons.length) {
      saved.risk_reasons = risk.reasons;
      try {
        const admin = await adminDb();
        await admin
          .from("roommate_messages")
          .update({ risk_reasons: risk.reasons.slice(0, 10) })
          .eq("id", saved.id);
        const { recordRiskFlag } = await import("@/lib/risk.server");
        await recordRiskFlag({
          targetType: "message",
          targetId: `roommate:${saved.id}`,
          score: risk.score,
          reasons: risk.reasons,
          userId: context.userId,
        });
      } catch (err) {
        console.error("[roommates] risk flag failed:", (err as Error).message);
      }
    }
    return saved;
  });

export const unmatchRoommate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ matchId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = loose(context.supabase);
    const { data: m } = await db
      .from("roommate_matches")
      .select("user_a, user_b")
      .eq("id", data.matchId)
      .maybeSingle();
    if (!m) throw new Error("Match not found.");
    const row = m as { user_a: string; user_b: string };
    const other = row.user_a === context.userId ? row.user_b : row.user_a;
    // Turn my like into a pass so we don't immediately re-match.
    await db
      .from("roommate_likes")
      .upsert(
        { from_user: context.userId, to_user: other, liked: false },
        { onConflict: "from_user,to_user" },
      );
    const { error } = await db.from("roommate_matches").delete().eq("id", data.matchId);
    if (error) throw friendlyDbError(error, "Could not unmatch.");
    return { ok: true };
  });
