import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { firstName, friendlyDbError, isMissingSchema, randomToken } from "@/lib/renter-db";
import {
  groupIntroMessage,
  INVITE_TTL_DAYS,
  MAX_GROUP_MEMBERS,
  tallyVotes,
} from "@/lib/rent-groups";

// Split-rent groups. Writes go through the service role after explicit
// membership checks (RLS in the migration mirrors these rules).

export interface RentGroupSummary {
  id: string;
  name: string;
  city: string | null;
  budget_total: number | null;
  created_at: string;
  role: "owner" | "member";
  member_count: number;
  shortlist_count: number;
}

export interface RentGroupMember {
  user_id: string;
  role: "owner" | "member";
  share_pct: number | null;
  joined_at: string;
  display_name: string | null;
  first_name: string;
}

export interface ShortlistItem {
  listing_id: string;
  added_by: string | null;
  created_at: string;
  title: string;
  price: number | null;
  deposit: number | null;
  cover_photo_url: string | null;
  city: string | null;
  address_line: string | null;
  status: string;
  up: number;
  down: number;
  score: number;
  my_vote: number;
}

export interface RentGroupInvite {
  id: string;
  token: string;
  email: string | null;
  expires_at: string;
  accepted_by: string | null;
  created_at: string;
}

export interface RentGroupDetail {
  unavailable: false;
  group: {
    id: string;
    name: string;
    city: string | null;
    budget_total: number | null;
    created_at: string;
    created_by: string;
  };
  me: { user_id: string; role: "owner" | "member" };
  members: RentGroupMember[];
  shortlist: ShortlistItem[];
  invites: RentGroupInvite[];
}

type Unavailable = { unavailable: true };

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

async function requireMember(db: SupabaseClient, groupId: string, userId: string) {
  const { data, error } = await db
    .from("rent_group_members")
    .select("role")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw friendlyDbError(error, "Could not load the group.");
  if (!data) throw new Error("You're not a member of this group.");
  return (data as { role: "owner" | "member" }).role;
}

async function requireOwner(db: SupabaseClient, groupId: string, userId: string) {
  const role = await requireMember(db, groupId, userId);
  if (role !== "owner") throw new Error("Only the group leader can do that.");
}

async function displayNames(db: SupabaseClient, ids: string[]) {
  const map = new Map<string, string | null>();
  if (!ids.length) return map;
  const { data } = await db.from("profiles").select("id, display_name").in("id", ids);
  for (const r of (data ?? []) as Array<{ id: string; display_name: string | null }>)
    map.set(r.id, r.display_name);
  return map;
}

async function writeLimit(userId: string) {
  const { enforceRateLimit } = await import("@/lib/rate-limit");
  await enforceRateLimit(
    `rentgroup:${userId}`,
    120,
    3600,
    "You're making changes too quickly. Please try again later.",
  );
}

const groupId = z.string().uuid();

/* ---------------- List / create ---------------- */

export const listMyGroups = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<Unavailable | { unavailable: false; groups: RentGroupSummary[] }> => {
      const db = await adminDb();
      const { data: mem, error } = await db
        .from("rent_group_members")
        .select("group_id, role")
        .eq("user_id", context.userId);
      if (error) {
        if (isMissingSchema(error)) return { unavailable: true };
        throw friendlyDbError(error, "Could not load your groups.");
      }
      const rows = (mem ?? []) as Array<{ group_id: string; role: "owner" | "member" }>;
      if (!rows.length) return { unavailable: false, groups: [] };
      const ids = rows.map((r) => r.group_id);
      const [{ data: groups }, { data: allMembers }, { data: shortlist }] = await Promise.all([
        db.from("rent_groups").select("id, name, city, budget_total, created_at").in("id", ids),
        db.from("rent_group_members").select("group_id").in("group_id", ids),
        db.from("rent_group_shortlist").select("group_id").in("group_id", ids),
      ]);
      const count = (list: unknown, id: string) =>
        ((list ?? []) as Array<{ group_id: string }>).filter((x) => x.group_id === id).length;
      const out = (
        (groups ?? []) as Array<Omit<RentGroupSummary, "role" | "member_count" | "shortlist_count">>
      )
        .map((g) => ({
          ...g,
          role: rows.find((r) => r.group_id === g.id)?.role ?? "member",
          member_count: count(allMembers, g.id),
          shortlist_count: count(shortlist, g.id),
        }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { unavailable: false, groups: out };
    },
  );

export const createGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(80),
        city: z.string().trim().max(80).optional(),
        budgetTotal: z.number().int().min(0).max(100_000_000).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await writeLimit(context.userId);
    const db = await adminDb();
    const { count } = await db
      .from("rent_group_members")
      .select("group_id", { count: "exact", head: true })
      .eq("user_id", context.userId);
    if ((count ?? 0) >= 10) throw new Error("You can be in up to 10 groups at a time.");
    const { data: g, error } = await db
      .from("rent_groups")
      .insert({
        name: data.name,
        city: data.city?.trim() || "Pune",
        budget_total: data.budgetTotal ?? null,
        created_by: context.userId,
      })
      .select("id")
      .single();
    if (error) throw friendlyDbError(error, "Could not create the group.");
    const id = (g as { id: string }).id;
    const { error: mErr } = await db
      .from("rent_group_members")
      .insert({ group_id: id, user_id: context.userId, role: "owner" });
    if (mErr) {
      await db.from("rent_groups").delete().eq("id", id);
      throw friendlyDbError(mErr, "Could not create the group.");
    }
    return { id };
  });

/* ---------------- Detail ---------------- */

export const getGroup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { groupId: string }) => ({ groupId: groupId.parse(input.groupId) }))
  .handler(async ({ data, context }): Promise<Unavailable | RentGroupDetail> => {
    const db = await adminDb();
    const probe = await db.from("rent_groups").select("id").limit(1);
    if (probe.error && isMissingSchema(probe.error)) return { unavailable: true };
    const role = await requireMember(db, data.groupId, context.userId);

    const [{ data: g }, { data: mem }, { data: sl }, { data: votes }, { data: inv }] =
      await Promise.all([
        db
          .from("rent_groups")
          .select("id, name, city, budget_total, created_at, created_by")
          .eq("id", data.groupId)
          .maybeSingle(),
        db
          .from("rent_group_members")
          .select("user_id, role, share_pct, joined_at")
          .eq("group_id", data.groupId)
          .order("joined_at", { ascending: true }),
        db
          .from("rent_group_shortlist")
          .select("listing_id, added_by, created_at")
          .eq("group_id", data.groupId)
          .order("created_at", { ascending: false }),
        db
          .from("rent_group_votes")
          .select("listing_id, user_id, vote")
          .eq("group_id", data.groupId),
        db
          .from("rent_group_invites")
          .select("id, token, email, expires_at, accepted_by, created_at")
          .eq("group_id", data.groupId)
          .is("accepted_by", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false }),
      ]);
    if (!g) throw new Error("Group not found.");

    const members = (mem ?? []) as Array<Omit<RentGroupMember, "display_name" | "first_name">>;
    const names = await displayNames(
      db,
      members.map((m) => m.user_id),
    );

    const shortRows = (sl ?? []) as Array<{
      listing_id: string;
      added_by: string | null;
      created_at: string;
    }>;
    const listingIds = shortRows.map((s) => s.listing_id);
    const { data: listings } = listingIds.length
      ? await db
          .from("listings")
          .select(
            "id, title, price_amount, deposit_amount, cover_photo_url, city, address_line, status",
          )
          .in("id", listingIds)
      : { data: [] };
    const lmap = new Map(
      (
        (listings ?? []) as Array<{
          id: string;
          title: string;
          price_amount: number | null;
          deposit_amount: number | null;
          cover_photo_url: string | null;
          city: string | null;
          address_line: string | null;
          status: string;
        }>
      ).map((l) => [l.id, l]),
    );
    const voteRows = (votes ?? []) as Array<{ listing_id: string; user_id: string; vote: number }>;
    const shortlist: ShortlistItem[] = shortRows
      .filter((s) => lmap.has(s.listing_id))
      .map((s) => {
        const l = lmap.get(s.listing_id)!;
        const vs = voteRows.filter((v) => v.listing_id === s.listing_id);
        return {
          ...s,
          title: l.title,
          price: l.price_amount,
          deposit: l.deposit_amount,
          cover_photo_url: l.cover_photo_url,
          city: l.city,
          address_line: l.address_line,
          status: l.status,
          ...tallyVotes(vs),
          my_vote: vs.find((v) => v.user_id === context.userId)?.vote ?? 0,
        };
      })
      .sort((a, b) => b.score - a.score);

    return {
      unavailable: false,
      group: g as RentGroupDetail["group"],
      me: { user_id: context.userId, role },
      members: members.map((m) => ({
        ...m,
        share_pct: m.share_pct == null ? null : Number(m.share_pct),
        display_name: names.get(m.user_id) ?? null,
        first_name: firstName(names.get(m.user_id)),
      })),
      shortlist,
      invites: (inv ?? []) as RentGroupInvite[],
    };
  });

export const updateGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        groupId,
        name: z.string().trim().min(1).max(80).optional(),
        city: z.string().trim().max(80).optional(),
        budgetTotal: z.number().int().min(0).max(100_000_000).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = await adminDb();
    await requireOwner(db, data.groupId, context.userId);
    const patch: Record<string, unknown> = {};
    if (data.name !== undefined) patch.name = data.name;
    if (data.city !== undefined) patch.city = data.city || null;
    if (data.budgetTotal !== undefined) patch.budget_total = data.budgetTotal;
    if (!Object.keys(patch).length) return { ok: true };
    const { error } = await db.from("rent_groups").update(patch).eq("id", data.groupId);
    if (error) throw friendlyDbError(error, "Could not update the group.");
    return { ok: true };
  });

export const deleteGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ groupId }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await adminDb();
    await requireOwner(db, data.groupId, context.userId);
    const { error } = await db.from("rent_groups").delete().eq("id", data.groupId);
    if (error) throw friendlyDbError(error, "Could not delete the group.");
    return { ok: true };
  });

/* ---------------- Members & shares ---------------- */

export const setMemberShares = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        groupId,
        shares: z
          .array(
            z.object({
              userId: z.string().uuid(),
              sharePct: z.number().min(0).max(100).nullable(),
            }),
          )
          .max(MAX_GROUP_MEMBERS),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = await adminDb();
    await requireOwner(db, data.groupId, context.userId);
    const total = data.shares.reduce((s, x) => s + (x.sharePct ?? 0), 0);
    if (total > 100.001) throw new Error("Shares can't add up to more than 100%.");
    for (const s of data.shares) {
      const { error } = await db
        .from("rent_group_members")
        .update({ share_pct: s.sharePct == null ? null : Math.round(s.sharePct * 100) / 100 })
        .eq("group_id", data.groupId)
        .eq("user_id", s.userId);
      if (error) throw friendlyDbError(error, "Could not save shares.");
    }
    return { ok: true };
  });

export const removeGroupMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ groupId, userId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const db = await adminDb();
    const myRole = await requireMember(db, data.groupId, context.userId);
    const self = data.userId === context.userId;
    if (!self && myRole !== "owner") throw new Error("Only the group leader can remove members.");
    if (self && myRole === "owner") {
      // Hand leadership to the longest-standing member, or delete an empty group.
      const { data: next } = await db
        .from("rent_group_members")
        .select("user_id")
        .eq("group_id", data.groupId)
        .neq("user_id", context.userId)
        .order("joined_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (!next) {
        await db.from("rent_groups").delete().eq("id", data.groupId);
        return { ok: true, deleted: true };
      }
      await db
        .from("rent_group_members")
        .update({ role: "owner" })
        .eq("group_id", data.groupId)
        .eq("user_id", (next as { user_id: string }).user_id);
    }
    const { error } = await db
      .from("rent_group_members")
      .delete()
      .eq("group_id", data.groupId)
      .eq("user_id", data.userId);
    if (error) throw friendlyDbError(error, "Could not remove the member.");
    await db
      .from("rent_group_votes")
      .delete()
      .eq("group_id", data.groupId)
      .eq("user_id", data.userId);
    return { ok: true, deleted: false };
  });

/* ---------------- Invites ---------------- */

export const createGroupInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ groupId, email: z.string().trim().email().max(320).optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await writeLimit(context.userId);
    const db = await adminDb();
    await requireMember(db, data.groupId, context.userId);
    const { count } = await db
      .from("rent_group_members")
      .select("user_id", { count: "exact", head: true })
      .eq("group_id", data.groupId);
    if ((count ?? 0) >= MAX_GROUP_MEMBERS)
      throw new Error(`Groups can have up to ${MAX_GROUP_MEMBERS} people.`);
    const token = randomToken(32);
    const expires = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000).toISOString();
    const { data: row, error } = await db
      .from("rent_group_invites")
      .insert({
        group_id: data.groupId,
        token,
        email: data.email?.toLowerCase() ?? null,
        created_by: context.userId,
        expires_at: expires,
      })
      .select("id, token, email, expires_at, accepted_by, created_at")
      .single();
    if (error) throw friendlyDbError(error, "Could not create an invite.");

    if (data.email) {
      // Email the invite (best effort; only if the address belongs to a user we
      // can't look up cheaply, we still send a plain email).
      try {
        const [{ data: g }, names] = await Promise.all([
          db.from("rent_groups").select("name").eq("id", data.groupId).maybeSingle(),
          displayNames(db, [context.userId]),
        ]);
        const { absoluteSiteUrl, renderEmail, sendEmail, escapeHtml } = await import("@/lib/email");
        const url = absoluteSiteUrl(`/join/${token}`);
        const who = names.get(context.userId) || "A friend";
        const gname = (g as { name?: string } | null)?.name ?? "a rent group";
        await sendEmail({
          to: data.email,
          subject: `${who} invited you to “${gname}” on Nestly`.slice(0, 150),
          html: renderEmail({
            heading: `${escapeHtml(who)} wants to find a place with you`,
            bodyHtml: `<p>Join “${escapeHtml(gname)}” to shortlist homes, vote together and split the rent.</p><p>This invite expires in ${INVITE_TTL_DAYS} days.</p>`,
            cta: { label: "Join the group", url },
          }),
          text: `${who} invited you to “${gname}” on Nestly: ${url}`,
        });
      } catch (err) {
        console.error("[rent-groups] invite email failed:", (err as Error).message);
      }
    }
    return row as RentGroupInvite;
  });

export const revokeGroupInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ groupId, inviteId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = await adminDb();
    await requireMember(db, data.groupId, context.userId);
    const { error } = await db
      .from("rent_group_invites")
      .delete()
      .eq("id", data.inviteId)
      .eq("group_id", data.groupId)
      .is("accepted_by", null);
    if (error) throw friendlyDbError(error, "Could not revoke the invite.");
    return { ok: true };
  });

export type InvitePreview =
  | Unavailable
  | {
      unavailable: false;
      state: "ok" | "expired" | "used" | "not_found" | "full" | "member" | "wrong_email";
      groupId: string | null;
      groupName: string | null;
      memberCount: number;
      inviterName: string | null;
    };

async function loadInvite(db: SupabaseClient, token: string) {
  const { data, error } = await db
    .from("rent_group_invites")
    .select("id, group_id, email, expires_at, accepted_by, created_by")
    .eq("token", token)
    .maybeSingle();
  return {
    error,
    invite: data as {
      id: string;
      group_id: string;
      email: string | null;
      expires_at: string;
      accepted_by: string | null;
      created_by: string | null;
    } | null,
  };
}

const tokenSchema = z.string().regex(/^[A-Za-z0-9]{20,100}$/);

export const previewGroupInvite = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { token: string }) => ({ token: tokenSchema.parse(input.token) }))
  .handler(async ({ data, context }): Promise<InvitePreview> => {
    const db = await adminDb();
    const { invite, error } = await loadInvite(db, data.token);
    if (error) {
      if (isMissingSchema(error)) return { unavailable: true };
      throw friendlyDbError(error, "Could not load the invite.");
    }
    const empty = {
      unavailable: false as const,
      groupId: null,
      groupName: null,
      memberCount: 0,
      inviterName: null,
    };
    if (!invite) return { ...empty, state: "not_found" };
    const [{ data: g }, { data: mem }, names] = await Promise.all([
      db.from("rent_groups").select("id, name").eq("id", invite.group_id).maybeSingle(),
      db.from("rent_group_members").select("user_id").eq("group_id", invite.group_id),
      displayNames(db, invite.created_by ? [invite.created_by] : []),
    ]);
    const members = ((mem ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
    const base = {
      unavailable: false as const,
      groupId: invite.group_id,
      groupName: (g as { name?: string } | null)?.name ?? null,
      memberCount: members.length,
      inviterName: invite.created_by ? (names.get(invite.created_by) ?? null) : null,
    };
    if (!g) return { ...empty, state: "not_found" };
    if (members.includes(context.userId)) return { ...base, state: "member" };
    if (invite.accepted_by) return { ...base, state: "used" };
    if (new Date(invite.expires_at).getTime() < Date.now()) return { ...base, state: "expired" };
    if (members.length >= MAX_GROUP_MEMBERS) return { ...base, state: "full" };
    if (invite.email) {
      const email = String((context.claims as { email?: string }).email ?? "").toLowerCase();
      if (email && email !== invite.email.toLowerCase()) return { ...base, state: "wrong_email" };
    }
    return { ...base, state: "ok" };
  });

export const acceptGroupInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ token: tokenSchema }).parse(input))
  .handler(async ({ data, context }) => {
    await writeLimit(context.userId);
    const db = await adminDb();
    const { invite, error } = await loadInvite(db, data.token);
    if (error) throw friendlyDbError(error, "Could not load the invite.");
    if (!invite) throw new Error("This invite link isn't valid.");
    const { data: existing } = await db
      .from("rent_group_members")
      .select("user_id")
      .eq("group_id", invite.group_id)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (existing) return { groupId: invite.group_id, alreadyMember: true };
    if (invite.accepted_by)
      throw new Error("This invite has already been used. Ask for a new link.");
    if (new Date(invite.expires_at).getTime() < Date.now())
      throw new Error("This invite has expired. Ask for a new link.");
    if (invite.email) {
      const email = String((context.claims as { email?: string }).email ?? "").toLowerCase();
      if (email !== invite.email.toLowerCase())
        throw new Error("This invite was sent to a different email address.");
    }
    // Claim the invite first (single use), then join.
    const { data: claimed, error: cErr } = await db
      .from("rent_group_invites")
      .update({ accepted_by: context.userId, accepted_at: new Date().toISOString() })
      .eq("id", invite.id)
      .is("accepted_by", null)
      .select("id")
      .maybeSingle();
    if (cErr) throw friendlyDbError(cErr, "Could not accept the invite.");
    if (!claimed) throw new Error("This invite has already been used. Ask for a new link.");
    const { error: jErr } = await db
      .from("rent_group_members")
      .insert({ group_id: invite.group_id, user_id: context.userId, role: "member" });
    if (jErr) {
      await db
        .from("rent_group_invites")
        .update({ accepted_by: null, accepted_at: null })
        .eq("id", invite.id);
      throw friendlyDbError(jErr, "Could not join the group.");
    }
    try {
      const [{ data: owners }, names] = await Promise.all([
        db
          .from("rent_group_members")
          .select("user_id")
          .eq("group_id", invite.group_id)
          .eq("role", "owner"),
        displayNames(db, [context.userId]),
      ]);
      const { notifyRenterEvent } = await import("@/lib/renter-notify.server");
      for (const o of (owners ?? []) as Array<{ user_id: string }>) {
        await notifyRenterEvent({
          userId: o.user_id,
          kind: "group_join",
          title: `${names.get(context.userId) || "Someone"} joined your rent group`,
          body: "Shortlist homes and vote together on Nestly.",
          path: `/dashboard/groups/${invite.group_id}`,
        });
      }
    } catch {
      /* best effort */
    }
    return { groupId: invite.group_id, alreadyMember: false };
  });

/* ---------------- Shortlist & votes ---------------- */

export const listGroupsForListing = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { listingId: string }) => ({
    listingId: z.string().min(1).max(200).parse(input.listingId),
  }))
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | Unavailable
      | { unavailable: false; groups: Array<{ id: string; name: string; added: boolean }> }
    > => {
      const db = await adminDb();
      const { data: mem, error } = await db
        .from("rent_group_members")
        .select("group_id")
        .eq("user_id", context.userId);
      if (error) {
        if (isMissingSchema(error)) return { unavailable: true };
        throw friendlyDbError(error, "Could not load your groups.");
      }
      const ids = ((mem ?? []) as Array<{ group_id: string }>).map((m) => m.group_id);
      if (!ids.length) return { unavailable: false, groups: [] };
      const isUuid = /^[0-9a-f-]{36}$/i.test(data.listingId);
      const [{ data: groups }, { data: sl }] = await Promise.all([
        db
          .from("rent_groups")
          .select("id, name")
          .in("id", ids)
          .order("created_at", { ascending: false }),
        isUuid
          ? db
              .from("rent_group_shortlist")
              .select("group_id")
              .in("group_id", ids)
              .eq("listing_id", data.listingId)
          : Promise.resolve({ data: [] }),
      ]);
      const added = new Set(((sl ?? []) as Array<{ group_id: string }>).map((s) => s.group_id));
      return {
        unavailable: false,
        groups: ((groups ?? []) as Array<{ id: string; name: string }>).map((g) => ({
          ...g,
          added: added.has(g.id),
        })),
      };
    },
  );

export const addToGroupShortlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ groupId, listingId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await writeLimit(context.userId);
    const db = await adminDb();
    await requireMember(db, data.groupId, context.userId);
    const { data: l } = await db
      .from("listings")
      .select("id, status")
      .eq("id", data.listingId)
      .maybeSingle();
    if (!l || (l as { status: string }).status !== "published")
      throw new Error("Only live listings can be shortlisted.");
    const { count } = await db
      .from("rent_group_shortlist")
      .select("listing_id", { count: "exact", head: true })
      .eq("group_id", data.groupId);
    if ((count ?? 0) >= 50) throw new Error("A shortlist can hold up to 50 homes.");
    const { error } = await db
      .from("rent_group_shortlist")
      .upsert(
        { group_id: data.groupId, listing_id: data.listingId, added_by: context.userId },
        { onConflict: "group_id,listing_id", ignoreDuplicates: true },
      );
    if (error) throw friendlyDbError(error, "Could not add to the shortlist.");
    return { ok: true };
  });

export const removeFromGroupShortlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ groupId, listingId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = await adminDb();
    await requireMember(db, data.groupId, context.userId);
    await db
      .from("rent_group_votes")
      .delete()
      .eq("group_id", data.groupId)
      .eq("listing_id", data.listingId);
    const { error } = await db
      .from("rent_group_shortlist")
      .delete()
      .eq("group_id", data.groupId)
      .eq("listing_id", data.listingId);
    if (error) throw friendlyDbError(error, "Could not remove it.");
    return { ok: true };
  });

export const voteOnShortlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        groupId,
        listingId: z.string().uuid(),
        vote: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await writeLimit(context.userId);
    const db = await adminDb();
    await requireMember(db, data.groupId, context.userId);
    const { data: onList } = await db
      .from("rent_group_shortlist")
      .select("listing_id")
      .eq("group_id", data.groupId)
      .eq("listing_id", data.listingId)
      .maybeSingle();
    if (!onList) throw new Error("That home isn't on the shortlist any more.");
    const { error } = await db.from("rent_group_votes").upsert(
      {
        group_id: data.groupId,
        listing_id: data.listingId,
        user_id: context.userId,
        vote: data.vote,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "group_id,listing_id,user_id" },
    );
    if (error) throw friendlyDbError(error, "Could not save your vote.");
    return { ok: true };
  });

/* ---------------- Message the owner as a group ---------------- */

export const messageOwnerAsGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ groupId, listingId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { enforceRateLimit } = await import("@/lib/rate-limit");
    await enforceRateLimit(
      `rentgroup-msg:${context.userId}`,
      10,
      3600,
      "You've contacted a lot of owners recently. Please try again later.",
    );
    const db = await adminDb();
    await requireOwner(db, data.groupId, context.userId);
    const { getDbListing, getDisplayName } = await import("@/lib/notify.server");
    const listing = await getDbListing(data.listingId);
    if (!listing || listing.status !== "published")
      throw new Error("This listing isn't accepting messages right now.");
    if (listing.owner_id === context.userId) throw new Error("This is your own listing.");

    const [{ data: g }, { data: mem }] = await Promise.all([
      db.from("rent_groups").select("name").eq("id", data.groupId).maybeSingle(),
      db
        .from("rent_group_members")
        .select("user_id")
        .eq("group_id", data.groupId)
        .order("joined_at", { ascending: true }),
    ]);
    const memberIds = ((mem ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
    const names = await displayNames(db, memberIds);

    // Open (or reuse) the leader's conversation with the owner.
    let conversationId: string | null = null;
    const { data: existing } = await db
      .from("conversations")
      .select("id")
      .eq("listing_id", listing.id)
      .eq("seeker_id", context.userId)
      .maybeSingle();
    if (existing) conversationId = (existing as { id: string }).id;
    else {
      const ownerName = listing.contact_name?.trim() || (await getDisplayName(listing.owner_id));
      const { data: created, error } = await db
        .from("conversations")
        .insert({
          listing_id: listing.id,
          seeker_id: context.userId,
          owner_id: listing.owner_id,
          owner_name: ownerName,
          owner_phone: listing.contact_phone,
          listing_title: listing.title,
          listing_photo: listing.cover_photo_url,
        })
        .select("id")
        .single();
      if (error) {
        const { data: again } = await db
          .from("conversations")
          .select("id")
          .eq("listing_id", listing.id)
          .eq("seeker_id", context.userId)
          .maybeSingle();
        conversationId = (again as { id: string } | null)?.id ?? null;
      } else conversationId = (created as { id: string }).id;
    }
    if (!conversationId) throw new Error("Could not open a conversation with the owner.");

    const body = groupIntroMessage({
      groupName: (g as { name?: string } | null)?.name ?? "our group",
      firstNames: memberIds.map((id) => firstName(names.get(id))),
      listingTitle: listing.title,
    });
    const { error: mErr } = await db.from("messages").insert({
      conversation_id: conversationId,
      sender_id: context.userId,
      body,
      kind: "text",
    });
    if (mErr) throw new Error("Could not send the message.");
    const { notifyNewMessage } = await import("@/lib/notify.server");
    await notifyNewMessage({ conversationId, senderId: context.userId, body });
    return { conversationId };
  });
