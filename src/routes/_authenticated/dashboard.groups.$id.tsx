import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  Copy,
  Loader2,
  MessageSquare,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserMinus,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { pageHead } from "@/lib/site";
import {
  createGroupInvite,
  getGroup,
  messageOwnerAsGroup,
  removeFromGroupShortlist,
  removeGroupMember,
  revokeGroupInvite,
  setMemberShares,
  voteOnShortlist,
  type RentGroupDetail,
  type ShortlistItem,
} from "@/lib/rent-groups.functions";
import { MAX_GROUP_MEMBERS, splitRent } from "@/lib/rent-groups";

export const Route = createFileRoute("/_authenticated/dashboard/groups/$id")({
  head: () =>
    pageHead({
      title: "Rent group",
      description: "Shortlist homes, vote and split the rent with your group.",
      path: "/dashboard/groups",
    }),
  component: GroupPage,
});

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const money = (n: number | null | undefined) => (n == null ? "—" : `₹${inr.format(n)}`);

function GroupPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const fetchGroup = useServerFn(getGroup);
  const invite = useServerFn(createGroupInvite);
  const revoke = useServerFn(revokeGroupInvite);
  const saveShares = useServerFn(setMemberShares);
  const removeMember = useServerFn(removeGroupMember);
  const vote = useServerFn(voteOnShortlist);
  const unshortlist = useServerFn(removeFromGroupShortlist);
  const messageOwner = useServerFn(messageOwnerAsGroup);

  const [data, setData] = useState<RentGroupDetail | { unavailable: true } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [shares, setShares] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      setError(null);
      const r = await fetchGroup({ data: { groupId: id } });
      setData(r);
      if (!r.unavailable) {
        setShares(
          Object.fromEntries(
            r.members.map((m) => [m.user_id, m.share_pct == null ? "" : String(m.share_pct)]),
          ),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the group");
    }
  }, [fetchGroup, id]);

  useEffect(() => {
    load();
    const ch = supabase.channel(`rent-group-${id}`);
    for (const table of ["rent_group_votes", "rent_group_shortlist", "rent_group_members"]) {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: `group_id=eq.${id}` },
        () => load(),
      );
    }
    ch.subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, load]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  async function act(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  const splitMembers = useMemo(() => {
    if (!data || data.unavailable) return [];
    return data.members.map((m) => ({ userId: m.user_id, sharePct: m.share_pct }));
  }, [data]);

  if (error)
    return (
      <div className="mx-auto max-w-[980px] px-4 py-12 text-center text-[14px] text-ink/65">
        <p>{error}</p>
        <Link to="/dashboard/groups" className="mt-3 inline-block font-medium text-ink underline">
          Back to groups
        </Link>
      </div>
    );
  if (!data)
    return (
      <div className="flex h-60 items-center justify-center text-ink/40">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  if (data.unavailable)
    return (
      <div className="mx-auto max-w-[980px] px-4 py-12 text-center">
        <p className="font-display text-lg font-semibold text-ink">Rent groups are coming soon</p>
      </div>
    );

  const isLeader = data.me.role === "owner";
  const nameOf = (uid: string) =>
    data.members.find((m) => m.user_id === uid)?.first_name ?? "Former member";
  const full = data.members.length >= MAX_GROUP_MEMBERS;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Invite link copied");
    } catch {
      window.prompt("Copy this invite link", text);
    }
  }

  return (
    <div className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6 lg:py-12">
      <Link
        to="/dashboard/groups"
        className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink/60 hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All groups
      </Link>
      <header className="mb-6">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          {data.group.name}
        </h1>
        <p className="mt-1 text-[13.5px] text-ink/60">
          {data.members.length} of {MAX_GROUP_MEMBERS} people
          {data.group.city ? ` · ${data.group.city}` : ""}
          {data.group.budget_total ? ` · ${money(data.group.budget_total)}/mo total budget` : ""}
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Shortlist */}
        <section>
          <h2 className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-ink/45">
            Shortlist ({data.shortlist.length})
          </h2>
          {data.shortlist.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-ink/12 p-6 text-center text-[13.5px] text-ink/55">
              Nothing shortlisted yet. Use “Add to group” on any listing.
              <div>
                <Link
                  to="/search"
                  search={{ mode: "rent" }}
                  className="mt-3 inline-flex h-9 items-center rounded-full bg-ink px-4 text-[12.5px] font-semibold text-background"
                >
                  Browse homes
                </Link>
              </div>
            </div>
          ) : (
            <ul className="space-y-4">
              {data.shortlist.map((s) => (
                <ShortlistCard
                  key={s.listing_id}
                  s={s}
                  busy={busy}
                  isLeader={isLeader}
                  split={s.price ? splitRent(s.price, splitMembers) : []}
                  nameOf={nameOf}
                  onVote={(v) =>
                    act(`vote-${s.listing_id}`, () =>
                      vote({ data: { groupId: id, listingId: s.listing_id, vote: v } }),
                    )
                  }
                  onRemove={() =>
                    act(
                      `rm-${s.listing_id}`,
                      () => unshortlist({ data: { groupId: id, listingId: s.listing_id } }),
                      "Removed from shortlist",
                    )
                  }
                  onMessage={async () => {
                    setBusy(`msg-${s.listing_id}`);
                    try {
                      await messageOwner({ data: { groupId: id, listingId: s.listing_id } });
                      toast.success("Message sent to the owner");
                      navigate({ to: "/dashboard/inbox" });
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : "Could not message the owner");
                    } finally {
                      setBusy(null);
                    }
                  }}
                />
              ))}
            </ul>
          )}
        </section>

        {/* Members + invites */}
        <aside className="space-y-6">
          <section className="rounded-2xl border border-ink/[0.08] bg-card p-4">
            <h2 className="mb-3 text-[13px] font-semibold text-ink">Members & rent shares</h2>
            <ul className="space-y-2">
              {data.members.map((m) => (
                <li key={m.user_id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-medium text-ink">
                      {m.display_name || m.first_name}
                      {m.user_id === data.me.user_id && <span className="text-ink/45"> (you)</span>}
                    </p>
                    {m.role === "owner" && <p className="text-[11px] text-ink/50">Group leader</p>}
                  </div>
                  <label className="sr-only" htmlFor={`share-${m.user_id}`}>
                    Share for {m.first_name} (%)
                  </label>
                  <input
                    id={`share-${m.user_id}`}
                    disabled={!isLeader}
                    inputMode="decimal"
                    placeholder="auto"
                    value={shares[m.user_id] ?? ""}
                    onChange={(e) =>
                      setShares((p) => ({
                        ...p,
                        [m.user_id]: e.target.value.replace(/[^\d.]/g, ""),
                      }))
                    }
                    className="h-9 w-16 rounded-lg border border-ink/10 bg-background px-2 text-right text-[13px] text-ink disabled:opacity-70"
                  />
                  <span className="text-[12px] text-ink/50">%</span>
                  {isLeader && m.user_id !== data.me.user_id && (
                    <button
                      type="button"
                      aria-label={`Remove ${m.first_name}`}
                      disabled={busy === `kick-${m.user_id}`}
                      onClick={() => {
                        if (!window.confirm(`Remove ${m.first_name} from the group?`)) return;
                        act(`kick-${m.user_id}`, () =>
                          removeMember({ data: { groupId: id, userId: m.user_id } }),
                        );
                      }}
                      className="grid h-8 w-8 place-items-center rounded-full text-ink/45 hover:bg-ink/[0.05] hover:text-ink"
                    >
                      <UserMinus className="h-4 w-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {isLeader ? (
              <button
                type="button"
                disabled={busy === "shares"}
                onClick={() =>
                  act(
                    "shares",
                    () =>
                      saveShares({
                        data: {
                          groupId: id,
                          shares: data.members.map((m) => ({
                            userId: m.user_id,
                            sharePct: shares[m.user_id] ? Number(shares[m.user_id]) : null,
                          })),
                        },
                      }),
                    "Shares saved",
                  )
                }
                className="mt-3 h-9 rounded-full border border-ink/12 px-4 text-[12.5px] font-medium text-ink hover:bg-ink/[0.04] disabled:opacity-50"
              >
                Save shares
              </button>
            ) : null}
            <p className="mt-2 text-[11.5px] text-ink/50">
              Leave a share blank to split the remainder equally.
            </p>
          </section>

          <section className="rounded-2xl border border-ink/[0.08] bg-card p-4">
            <h2 className="mb-1 text-[13px] font-semibold text-ink">Invite people</h2>
            {full ? (
              <p className="text-[12.5px] text-ink/60">
                This group is full ({MAX_GROUP_MEMBERS} people).
              </p>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  act(
                    "invite",
                    async () => {
                      const inv = await invite({
                        data: { groupId: id, email: inviteEmail.trim() || undefined },
                      });
                      setInviteEmail("");
                      await copy(`${origin}/join/${inv.token}`);
                    },
                    inviteEmail.trim() ? "Invite emailed" : undefined,
                  );
                }}
                className="space-y-2"
              >
                <p className="text-[12px] text-ink/55">
                  Each link works once and expires in 7 days. Add an email to send it directly.
                </p>
                <label className="sr-only" htmlFor="invite-email">
                  Email (optional)
                </label>
                <input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  placeholder="friend@email.com (optional)"
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="h-10 w-full rounded-xl border border-ink/10 bg-background px-3 text-[13.5px] text-ink outline-none focus:border-ink/40"
                />
                <button
                  type="submit"
                  disabled={busy === "invite"}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-ink text-[13px] font-semibold text-background hover:brightness-110 disabled:opacity-50"
                >
                  {busy === "invite" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  Create & copy invite link
                </button>
              </form>
            )}
            {data.invites.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {data.invites.map((inv) => (
                  <li key={inv.id} className="flex items-center gap-2 text-[12px] text-ink/65">
                    <span className="min-w-0 flex-1 truncate">
                      {inv.email ?? "Link"} · expires{" "}
                      {new Date(inv.expires_at).toLocaleDateString()}
                    </span>
                    <button
                      type="button"
                      onClick={() => copy(`${origin}/join/${inv.token}`)}
                      className="font-medium text-ink/70 hover:text-ink"
                    >
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        act(`rev-${inv.id}`, () =>
                          revoke({ data: { groupId: id, inviteId: inv.id } }),
                        )
                      }
                      className="font-medium text-ink/50 hover:text-ink"
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <button
            type="button"
            onClick={() => {
              const msg = isLeader
                ? "Leave this group? Leadership passes to the next member (or the group is deleted if you're the only one)."
                : "Leave this group?";
              if (!window.confirm(msg)) return;
              act("leave", async () => {
                await removeMember({ data: { groupId: id, userId: data.me.user_id } });
                navigate({ to: "/dashboard/groups" });
              });
            }}
            className="text-[12.5px] font-medium text-ink/55 hover:text-ink"
          >
            Leave group
          </button>
        </aside>
      </div>
    </div>
  );
}

function ShortlistCard({
  s,
  busy,
  isLeader,
  split,
  nameOf,
  onVote,
  onRemove,
  onMessage,
}: {
  s: ShortlistItem;
  busy: string | null;
  isLeader: boolean;
  split: Array<{ userId: string; pct: number; amount: number }>;
  nameOf: (uid: string) => string;
  onVote: (v: -1 | 0 | 1) => void;
  onRemove: () => void;
  onMessage: () => void;
}) {
  const live = s.status === "published";
  return (
    <li className="overflow-hidden rounded-2xl border border-ink/[0.08] bg-card">
      <div className="flex gap-3 p-4">
        {s.cover_photo_url ? (
          <img
            src={s.cover_photo_url}
            alt=""
            className="h-20 w-24 shrink-0 rounded-xl object-cover"
          />
        ) : (
          <div className="h-20 w-24 shrink-0 rounded-xl bg-muted" />
        )}
        <div className="min-w-0 flex-1">
          <Link
            to="/listing/$id"
            params={{ id: s.listing_id }}
            className="line-clamp-2 text-[14px] font-semibold text-ink hover:underline"
          >
            {s.title}
          </Link>
          <p className="mt-0.5 text-[12.5px] text-ink/60">
            {money(s.price)}/mo · {money(s.deposit)} deposit
          </p>
          {s.address_line && <p className="truncate text-[12px] text-ink/50">{s.address_line}</p>}
          {!live && <p className="mt-1 text-[11.5px] font-medium text-coral">No longer listed</p>}
        </div>
      </div>

      {split.length > 0 && (
        <div className="border-t border-ink/[0.06] px-4 py-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink/45">
            Rent split
          </p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12.5px] sm:grid-cols-3">
            {split.map((l) => (
              <li key={l.userId} className="flex justify-between gap-2">
                <span className="truncate text-ink/65">
                  {nameOf(l.userId)} <span className="text-ink/40">({l.pct}%)</span>
                </span>
                <span className="font-medium text-ink">{money(l.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-ink/[0.06] px-4 py-3">
        <button
          type="button"
          aria-pressed={s.my_vote === 1}
          aria-label="Vote yes"
          disabled={busy === `vote-${s.listing_id}`}
          onClick={() => onVote(s.my_vote === 1 ? 0 : 1)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12.5px] ${
            s.my_vote === 1
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-ink/12 text-ink"
          }`}
        >
          <ThumbsUp className="h-3.5 w-3.5" /> {s.up}
        </button>
        <button
          type="button"
          aria-pressed={s.my_vote === -1}
          aria-label="Vote no"
          disabled={busy === `vote-${s.listing_id}`}
          onClick={() => onVote(s.my_vote === -1 ? 0 : -1)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12.5px] ${
            s.my_vote === -1 ? "border-ink bg-ink text-background" : "border-ink/12 text-ink"
          }`}
        >
          <ThumbsDown className="h-3.5 w-3.5" /> {s.down}
        </button>
        <span className="flex-1" />
        {live &&
          (isLeader ? (
            <button
              type="button"
              disabled={busy === `msg-${s.listing_id}`}
              onClick={onMessage}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-semibold text-background hover:brightness-110 disabled:opacity-50"
            >
              {busy === `msg-${s.listing_id}` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5" />
              )}
              Message owner as group
            </button>
          ) : (
            <span className="text-[11.5px] text-ink/50">
              The group leader can message the owner
            </span>
          ))}
        <button
          type="button"
          aria-label="Remove from shortlist"
          disabled={busy === `rm-${s.listing_id}`}
          onClick={onRemove}
          className="grid h-9 w-9 place-items-center rounded-full text-ink/45 hover:bg-ink/[0.05] hover:text-ink"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </li>
  );
}
