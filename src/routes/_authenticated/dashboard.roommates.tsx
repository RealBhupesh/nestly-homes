import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Heart, Loader2, MessageCircle, UserRound, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { pageHead } from "@/lib/site";
import { MessageRiskBanner } from "@/components/nestly/trust/MessageRiskBanner";
import {
  getMyRoommateProfile,
  listRoommateFeed,
  listRoommateMatches,
  listRoommateMessages,
  reactToRoommate,
  saveRoommateProfile,
  sendRoommateMessage,
  unmatchRoommate,
  type RoommateFeedResult,
  type RoommateMatch,
  type RoommateMessage,
  type RoommateProfileInput,
} from "@/lib/roommates.functions";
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
  label,
  type Compatibility,
  type RoommateProfile,
} from "@/lib/roommates";

export const Route = createFileRoute("/_authenticated/dashboard/roommates")({
  head: () =>
    pageHead({
      title: "Roommates",
      description: "Find compatible roommates, match and chat on Nestly.",
      path: "/dashboard/roommates",
    }),
  component: RoommatesPage,
});

type Tab = "discover" | "matches" | "profile";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function budgetText(p: RoommateProfile) {
  if (p.budget_min == null && p.budget_max == null) return null;
  if (p.budget_min != null && p.budget_max != null)
    return `₹${inr.format(p.budget_min)}–${inr.format(p.budget_max)}`;
  if (p.budget_max != null) return `up to ₹${inr.format(p.budget_max)}`;
  return `from ₹${inr.format(p.budget_min!)}`;
}

function Unavailable() {
  return (
    <div className="rounded-2xl border border-dashed border-ink/12 p-8 text-center">
      <p className="font-display text-lg font-semibold text-ink">
        Roommate matching is coming soon
      </p>
      <p className="mt-1 text-[13.5px] text-ink/60">
        We're switching this feature on. Check back shortly.
      </p>
    </div>
  );
}

function Avatar({
  p,
  size = 48,
}: {
  p: Pick<RoommateProfile, "photo_url" | "display_name"> | null;
  size?: number;
}) {
  if (p?.photo_url)
    return (
      <img
        src={p.photo_url}
        alt=""
        style={{ width: size, height: size }}
        className="shrink-0 rounded-full object-cover"
      />
    );
  return (
    <span
      style={{ width: size, height: size }}
      className="grid shrink-0 place-items-center rounded-full bg-ink/[0.07] font-semibold text-ink/60"
      aria-hidden
    >
      {(p?.display_name ?? "?").slice(0, 1).toUpperCase()}
    </span>
  );
}

function ScorePill({ c }: { c: Compatibility | null }) {
  if (!c) return null;
  const tone =
    c.score >= 75
      ? "bg-emerald-500/12 text-emerald-700"
      : c.score >= 50
        ? "bg-amber-500/12 text-amber-700"
        : "bg-ink/[0.06] text-ink/60";
  return (
    <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${tone}`}>
      {c.score}% match
    </span>
  );
}

function ProfileCard({
  p,
  c,
  actions,
}: {
  p: RoommateProfile;
  c: Compatibility | null;
  actions?: React.ReactNode;
}) {
  const facts = [
    p.age_range,
    p.occupation ? label(p.occupation) : null,
    p.college_or_company,
    budgetText(p),
    p.move_in
      ? `Moving ${new Date(p.move_in).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`
      : null,
  ].filter(Boolean);
  const habits = [
    p.smoking && `Smoking: ${label(p.smoking)}`,
    p.drinking && `Drinking: ${label(p.drinking)}`,
    p.food && label(p.food),
    p.sleep && label(p.sleep),
    p.pets && label(p.pets),
    p.cleanliness && `Tidiness ${p.cleanliness}/5`,
    p.guests && `Guests: ${label(p.guests)}`,
    p.wfh ? "Works from home" : null,
  ].filter(Boolean) as string[];
  return (
    <article className="rounded-2xl border border-ink/[0.08] bg-card p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <Avatar p={p} size={56} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="truncate font-display text-lg font-semibold text-ink">
              {p.display_name}
            </h3>
            <ScorePill c={c} />
          </div>
          <p className="mt-0.5 text-[12.5px] text-ink/60">{facts.join(" · ")}</p>
          <p className="mt-0.5 text-[12.5px] text-ink/60">
            {p.city}
            {p.preferred_areas.length ? ` · ${p.preferred_areas.join(", ")}` : ""}
          </p>
        </div>
      </div>
      {p.about && <p className="mt-3 whitespace-pre-line text-[13.5px] text-ink/75">{p.about}</p>}
      {habits.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {habits.map((h) => (
            <li
              key={h}
              className="rounded-full bg-ink/[0.05] px-2.5 py-1 text-[11.5px] text-ink/70"
            >
              {h}
            </li>
          ))}
        </ul>
      )}
      {c && (c.reasons.length > 0 || c.warnings.length > 0) && (
        <div className="mt-3 grid gap-1 text-[12px]">
          {c.reasons.slice(0, 4).map((r) => (
            <p key={r} className="text-emerald-700">
              ✓ {r}
            </p>
          ))}
          {c.warnings.slice(0, 3).map((w) => (
            <p key={w} className="text-ink/55">
              • {w}
            </p>
          ))}
        </div>
      )}
      {actions && <div className="mt-4 flex gap-2">{actions}</div>}
    </article>
  );
}

/* ---------------- Discover ---------------- */

function Discover({
  onNeedProfile,
  onMatched,
}: {
  onNeedProfile: () => void;
  onMatched: () => void;
}) {
  const fetchFeed = useServerFn(listRoommateFeed);
  const react = useServerFn(reactToRoommate);
  const [feed, setFeed] = useState<RoommateFeedResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setFeed(await fetchFeed());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load roommates");
    }
  }, [fetchFeed]);
  useEffect(() => {
    load();
  }, [load]);

  if (error)
    return (
      <div className="rounded-2xl border border-ink/10 p-6 text-center text-[13.5px] text-ink/65">
        {error}{" "}
        <button type="button" onClick={load} className="font-medium text-ink underline">
          Retry
        </button>
      </div>
    );
  if (!feed)
    return (
      <div className="flex h-40 items-center justify-center text-ink/40">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  if (feed.unavailable) return <Unavailable />;
  if (feed.needsProfile)
    return (
      <div className="rounded-2xl border border-dashed border-ink/12 p-8 text-center">
        <p className="font-display text-lg font-semibold text-ink">Create your roommate profile</p>
        <p className="mt-1 text-[13.5px] text-ink/60">
          We use it to find people whose budget, areas and habits fit yours.
        </p>
        <button
          type="button"
          onClick={onNeedProfile}
          className="mt-4 h-10 rounded-full bg-ink px-5 text-[13px] font-semibold text-background hover:brightness-110"
        >
          Set up profile
        </button>
      </div>
    );
  if (feed.items.length === 0)
    return (
      <div className="rounded-2xl border border-dashed border-ink/12 p-8 text-center text-[13.5px] text-ink/60">
        You've seen everyone for now. New people join regularly — check back soon.
      </div>
    );

  async function act(userId: string, like: boolean) {
    setBusy(userId);
    try {
      const r = await react({ data: { toUser: userId, like } });
      setFeed((f) =>
        f && !f.unavailable && !f.needsProfile
          ? { ...f, items: f.items.filter((x) => x.profile.user_id !== userId) }
          : f,
      );
      if (r.matched) {
        toast.success("It's a match! Say hi in Matches.");
        onMatched();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {feed.items.map(({ profile, compatibility }) => (
        <ProfileCard
          key={profile.user_id}
          p={profile}
          c={compatibility}
          actions={
            <>
              <button
                type="button"
                disabled={busy === profile.user_id}
                onClick={() => act(profile.user_id, false)}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full border border-ink/12 text-[13px] font-medium text-ink hover:bg-ink/[0.04] disabled:opacity-50"
              >
                <X className="h-4 w-4" /> Pass
              </button>
              <button
                type="button"
                disabled={busy === profile.user_id}
                onClick={() => act(profile.user_id, true)}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-ink text-[13px] font-semibold text-background hover:brightness-110 disabled:opacity-50"
              >
                <Heart className="h-4 w-4" /> Like
              </button>
            </>
          }
        />
      ))}
    </div>
  );
}

/* ---------------- Matches + chat ---------------- */

function Chat({
  match,
  userId,
  onUnmatched,
}: {
  match: RoommateMatch;
  userId: string;
  onUnmatched: () => void;
}) {
  const fetchMsgs = useServerFn(listRoommateMessages);
  const send = useServerFn(sendRoommateMessage);
  const unmatch = useServerFn(unmatchRoommate);
  const [msgs, setMsgs] = useState<RoommateMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    setMsgs(null);
    fetchMsgs({ data: { matchId: match.id } })
      .then((r) => alive && setMsgs(r))
      .catch(() => alive && setMsgs([]));
    const ch = supabase
      .channel(`rm-msgs-${match.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "roommate_messages",
          filter: `match_id=eq.${match.id}`,
        },
        (payload) => {
          const m = payload.new as RoommateMessage;
          if (!m?.id) return;
          setMsgs((prev) => {
            const list = prev ?? [];
            return list.some((x) => x.id === m.id)
              ? list.map((x) => (x.id === m.id ? { ...x, ...m } : x))
              : [...list, m];
          });
        },
      )
      .subscribe();
    return () => {
      alive = false;
      supabase.removeChannel(ch);
    };
  }, [match.id, fetchMsgs]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs?.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const saved = await send({ data: { matchId: match.id, body } });
      setDraft("");
      setMsgs((prev) => {
        const list = prev ?? [];
        return list.some((x) => x.id === saved.id) ? list : [...list, saved];
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Message not sent");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[60dvh] min-h-[420px] flex-col rounded-2xl border border-ink/[0.08] bg-card">
      <div className="flex items-center gap-3 border-b border-ink/[0.08] px-4 py-3">
        <Avatar p={match.other} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold text-ink">
            {match.other?.display_name ?? "Former member"}
          </p>
          <p className="text-[11.5px] text-ink/55">
            {match.compatibility ? `${match.compatibility.score}% match` : "Matched"}
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            if (!window.confirm("Unmatch? This removes the chat for both of you.")) return;
            try {
              await unmatch({ data: { matchId: match.id } });
              onUnmatched();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not unmatch");
            }
          }}
          className="rounded-full border border-ink/12 px-3 py-1.5 text-[11.5px] font-medium text-ink/70 hover:text-ink"
        >
          Unmatch
        </button>
      </div>
      <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
        {msgs === null ? (
          <div className="flex h-full items-center justify-center text-ink/40">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : msgs.length === 0 ? (
          <p className="pt-10 text-center text-[13px] text-ink/55">
            You both liked each other. Say hello and talk about budgets, areas and timing.
          </p>
        ) : (
          msgs.map((m) => {
            const mine = m.sender_id === userId;
            return (
              <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-[13.5px] ${
                    mine ? "bg-ink text-cream" : "border border-border/60 bg-background text-ink"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  {m.risk_reasons && m.risk_reasons.length > 0 && (
                    <MessageRiskBanner reasons={m.risk_reasons} className="mt-1.5" />
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottom} />
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-ink/[0.08] p-3">
        <label htmlFor="rm-draft" className="sr-only">
          Message
        </label>
        <input
          id="rm-draft"
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, 4000))}
          placeholder="Write a message…"
          className="h-10 flex-1 rounded-full border border-ink/10 bg-background px-4 text-[13.5px] text-ink outline-none focus:border-ink/40"
        />
        <button
          type="submit"
          disabled={!draft.trim() || sending}
          className="h-10 rounded-full bg-ink px-4 text-[13px] font-semibold text-background disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  );
}

function Matches({ userId, refreshKey }: { userId: string; refreshKey: number }) {
  const fetchMatches = useServerFn(listRoommateMatches);
  const [state, setState] = useState<Awaited<ReturnType<typeof listRoommateMatches>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setState(await fetchMatches());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load matches");
    }
  }, [fetchMatches]);
  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (error) return <p className="text-[13.5px] text-ink/65">{error}</p>;
  if (!state)
    return (
      <div className="flex h-40 items-center justify-center text-ink/40">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  if (state.unavailable) return <Unavailable />;
  if (state.matches.length === 0)
    return (
      <div className="rounded-2xl border border-dashed border-ink/12 p-8 text-center text-[13.5px] text-ink/60">
        No matches yet. When someone you liked likes you back, they'll show up here.
      </div>
    );
  const active = state.matches.find((m) => m.id === activeId) ?? null;
  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <ul className={`space-y-2 ${active ? "hidden lg:block" : ""}`}>
        {state.matches.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              onClick={() => setActiveId(m.id)}
              className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
                m.id === activeId
                  ? "border-ink/30 bg-muted/60"
                  : "border-ink/[0.08] bg-card hover:bg-muted/40"
              }`}
            >
              <Avatar p={m.other} size={40} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-semibold text-ink">
                  {m.other?.display_name ?? "Former member"}
                </p>
                <p className="text-[11.5px] text-ink/55">
                  {m.compatibility ? `${m.compatibility.score}% match` : "Matched"}
                </p>
              </div>
              <MessageCircle className="h-4 w-4 text-ink/40" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {active ? (
        <div>
          <button
            type="button"
            onClick={() => setActiveId(null)}
            className="mb-2 text-[12.5px] font-medium text-ink/60 hover:text-ink lg:hidden"
          >
            ← All matches
          </button>
          {active.other && (
            <div className="mb-3">
              <ProfileCard p={active.other} c={active.compatibility} />
            </div>
          )}
          <Chat
            match={active}
            userId={userId}
            onUnmatched={() => {
              setActiveId(null);
              load();
            }}
          />
        </div>
      ) : (
        <div className="hidden place-items-center rounded-2xl border border-dashed border-ink/12 p-8 text-[13.5px] text-ink/55 lg:grid">
          Pick a match to chat.
        </div>
      )}
    </div>
  );
}

/* ---------------- Profile editor ---------------- */

type Form = {
  display_name: string;
  age_range: string;
  gender: string;
  preferred_gender: string;
  city: string;
  areas: string;
  budget_min: string;
  budget_max: string;
  move_in: string;
  occupation: string;
  college_or_company: string;
  smoking: string;
  drinking: string;
  food: string;
  pets: string;
  sleep: string;
  cleanliness: string;
  guests: string;
  wfh: string;
  about: string;
  photo_url: string;
  is_active: boolean;
};

function toForm(p: RoommateProfile | null, fallbackName: string): Form {
  return {
    display_name: p?.display_name ?? fallbackName,
    age_range: p?.age_range ?? "",
    gender: p?.gender ?? "prefer_not",
    preferred_gender: p?.preferred_gender ?? "any",
    city: p?.city ?? "Pune",
    areas: (p?.preferred_areas ?? []).join(", "),
    budget_min: p?.budget_min?.toString() ?? "",
    budget_max: p?.budget_max?.toString() ?? "",
    move_in: p?.move_in ?? "",
    occupation: p?.occupation ?? "",
    college_or_company: p?.college_or_company ?? "",
    smoking: p?.smoking ?? "",
    drinking: p?.drinking ?? "",
    food: p?.food ?? "",
    pets: p?.pets ?? "",
    sleep: p?.sleep ?? "",
    cleanliness: p?.cleanliness?.toString() ?? "",
    guests: p?.guests ?? "",
    wfh: p?.wfh == null ? "" : p.wfh ? "yes" : "no",
    about: p?.about ?? "",
    photo_url: p?.photo_url ?? "",
    is_active: p?.is_active ?? true,
  };
}

const fieldCls =
  "mt-1 h-10 w-full rounded-xl border border-ink/10 bg-background px-3 text-[13.5px] text-ink outline-none focus:border-ink/40";
const lblCls = "text-[11.5px] font-semibold uppercase tracking-wider text-ink/45";

function Select({
  id,
  label: l,
  value,
  onChange,
  options,
  allowEmpty = true,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  allowEmpty?: boolean;
}) {
  return (
    <label htmlFor={id} className="block">
      <span className={lblCls}>{l}</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={fieldCls}>
        {allowEmpty && <option value="">—</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {/^\d/.test(o) ? o : label(o)}
          </option>
        ))}
      </select>
    </label>
  );
}

function ProfileEditor({ onSaved }: { onSaved: () => void }) {
  const { user } = useAuth();
  const fetchMine = useServerFn(getMyRoommateProfile);
  const save = useServerFn(saveRoommateProfile);
  const [form, setForm] = useState<Form | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const fallback =
      (user?.user_metadata?.display_name as string | undefined) ??
      (user?.user_metadata?.full_name as string | undefined) ??
      "";
    fetchMine()
      .then((r) => {
        if (r.unavailable) setUnavailable(true);
        else setForm(toForm(r.profile, fallback.split(" ")[0] ?? ""));
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Could not load"));
  }, [fetchMine, user?.id]);

  if (unavailable) return <Unavailable />;
  if (loadError) return <p className="text-[13.5px] text-ink/65">{loadError}</p>;
  if (!form)
    return (
      <div className="flex h-40 items-center justify-center text-ink/40">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );

  const set = (k: keyof Form) => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const num = (s: string) => (s.trim() ? Number(s.replace(/\D/g, "")) : null);
  const opt = <T,>(s: string) => (s ? (s as T) : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      await save({
        data: {
          display_name: form.display_name,
          age_range: opt(form.age_range),
          gender: form.gender as RoommateProfile["gender"],
          preferred_gender: form.preferred_gender as RoommateProfile["preferred_gender"],
          city: form.city,
          preferred_areas: form.areas
            .split(",")
            .map((a) => a.trim())
            .filter(Boolean)
            .slice(0, 10),
          budget_min: num(form.budget_min),
          budget_max: num(form.budget_max),
          move_in: form.move_in || null,
          occupation: opt(form.occupation),
          college_or_company: form.college_or_company || null,
          smoking: opt(form.smoking),
          drinking: opt(form.drinking),
          food: opt(form.food),
          pets: opt(form.pets),
          sleep: opt(form.sleep),
          cleanliness: num(form.cleanliness),
          guests: opt(form.guests),
          wfh: form.wfh === "" ? null : form.wfh === "yes",
          about: form.about || null,
          photo_url: form.photo_url || null,
          is_active: form.is_active,
        } as RoommateProfileInput,
      });
      toast.success("Profile saved");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-ink/[0.08] bg-card p-5">
      <section className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={lblCls}>Display name</span>
          <input
            required
            maxLength={60}
            value={form.display_name}
            onChange={(e) => set("display_name")(e.target.value)}
            className={fieldCls}
          />
        </label>
        <Select
          id="rm-age"
          label="Age range"
          value={form.age_range}
          onChange={set("age_range")}
          options={AGE_RANGES}
        />
        <Select
          id="rm-gender"
          label="I am"
          value={form.gender}
          onChange={set("gender")}
          options={GENDERS}
          allowEmpty={false}
        />
        <Select
          id="rm-pref"
          label="Happy to live with"
          value={form.preferred_gender}
          onChange={set("preferred_gender")}
          options={PREFERRED_GENDERS}
          allowEmpty={false}
        />
        <label className="block">
          <span className={lblCls}>City</span>
          <input
            required
            maxLength={80}
            value={form.city}
            onChange={(e) => set("city")(e.target.value)}
            className={fieldCls}
          />
        </label>
        <label className="block">
          <span className={lblCls}>Preferred areas (comma separated)</span>
          <input
            value={form.areas}
            placeholder="Baner, Aundh, Wakad"
            onChange={(e) => set("areas")(e.target.value)}
            className={fieldCls}
          />
        </label>
        <label className="block">
          <span className={lblCls}>My budget from (₹/mo)</span>
          <input
            inputMode="numeric"
            value={form.budget_min}
            onChange={(e) => set("budget_min")(e.target.value.replace(/\D/g, ""))}
            className={fieldCls}
          />
        </label>
        <label className="block">
          <span className={lblCls}>My budget up to (₹/mo)</span>
          <input
            inputMode="numeric"
            value={form.budget_max}
            onChange={(e) => set("budget_max")(e.target.value.replace(/\D/g, ""))}
            className={fieldCls}
          />
        </label>
        <label className="block">
          <span className={lblCls}>Move-in date</span>
          <input
            type="date"
            value={form.move_in}
            onChange={(e) => set("move_in")(e.target.value)}
            className={fieldCls}
          />
        </label>
        <Select
          id="rm-occ"
          label="I'm a"
          value={form.occupation}
          onChange={set("occupation")}
          options={OCCUPATIONS}
        />
        <label className="block sm:col-span-2">
          <span className={lblCls}>College or company (optional)</span>
          <input
            maxLength={120}
            value={form.college_or_company}
            onChange={(e) => set("college_or_company")(e.target.value)}
            className={fieldCls}
          />
        </label>
      </section>

      <section>
        <h3 className="mb-3 text-[13px] font-semibold text-ink">Lifestyle</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            id="rm-smoke"
            label="Smoking"
            value={form.smoking}
            onChange={set("smoking")}
            options={HABITS}
          />
          <Select
            id="rm-drink"
            label="Drinking"
            value={form.drinking}
            onChange={set("drinking")}
            options={HABITS}
          />
          <Select
            id="rm-food"
            label="Food"
            value={form.food}
            onChange={set("food")}
            options={FOODS}
          />
          <Select
            id="rm-pets"
            label="Pets"
            value={form.pets}
            onChange={set("pets")}
            options={PETS}
          />
          <Select
            id="rm-sleep"
            label="Sleep"
            value={form.sleep}
            onChange={set("sleep")}
            options={SLEEPS}
          />
          <Select
            id="rm-guests"
            label="Guests over"
            value={form.guests}
            onChange={set("guests")}
            options={GUESTS}
          />
          <Select
            id="rm-clean"
            label="Tidiness (1–5)"
            value={form.cleanliness}
            onChange={set("cleanliness")}
            options={["1", "2", "3", "4", "5"]}
          />
          <Select
            id="rm-wfh"
            label="Work from home"
            value={form.wfh}
            onChange={set("wfh")}
            options={["yes", "no"]}
          />
        </div>
      </section>

      <section className="grid gap-4">
        <label className="block">
          <span className={lblCls}>About me</span>
          <textarea
            rows={4}
            maxLength={1000}
            value={form.about}
            onChange={(e) => set("about")(e.target.value)}
            placeholder="What's your routine like? What are you looking for in a flatmate?"
            className="mt-1 w-full rounded-xl border border-ink/10 bg-background p-3 text-[13.5px] text-ink outline-none focus:border-ink/40"
          />
          <span className="mt-1 block text-[11.5px] text-ink/50">
            Keep phone numbers and emails out — share them in chat after you match.
          </span>
        </label>
        <label className="block">
          <span className={lblCls}>Photo link (optional, https)</span>
          <input
            type="url"
            value={form.photo_url}
            onChange={(e) => set("photo_url")(e.target.value)}
            placeholder="Uses your account photo if empty"
            className={fieldCls}
          />
        </label>
        <label className="flex items-center gap-2 text-[13.5px] text-ink">
          <input
            type="checkbox"
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            className="h-4 w-4"
          />
          Show my profile to others (untick to pause)
        </label>
      </section>

      <button
        type="submit"
        disabled={saving}
        className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-6 text-[13.5px] font-semibold text-background hover:brightness-110 disabled:opacity-60"
      >
        {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save profile
      </button>
    </form>
  );
}

/* ---------------- Page ---------------- */

function RoommatesPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("discover");
  const [discoverKey, setDiscoverKey] = useState(0);
  const [matchesKey, setMatchesKey] = useState(0);

  return (
    <div className="mx-auto max-w-[1040px] px-4 py-8 sm:px-6 lg:py-12">
      <header className="mb-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink/45">
          Flatmates
        </p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Roommates
        </h1>
        <p className="mt-2 max-w-lg text-[14px] text-ink/60">
          People sorted by how well your budget, areas, timing and habits line up. Chat opens when
          you both say yes.
        </p>
      </header>

      <div
        role="tablist"
        className="mb-6 inline-flex rounded-full border border-ink/10 bg-card p-1"
      >
        {(
          [
            ["discover", "Discover", Heart],
            ["matches", "Matches", MessageCircle],
            ["profile", "My profile", UserRound],
          ] as const
        ).map(([t, l, Icon]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            type="button"
            onClick={() => setTab(t)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition ${
              tab === t ? "bg-ink text-background" : "text-ink/60 hover:text-ink"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden /> {l}
          </button>
        ))}
      </div>

      {tab === "discover" && (
        <Discover
          key={discoverKey}
          onNeedProfile={() => setTab("profile")}
          onMatched={() => setMatchesKey((n) => n + 1)}
        />
      )}
      {tab === "matches" && user && <Matches userId={user.id} refreshKey={matchesKey} />}
      {tab === "profile" && (
        <ProfileEditor
          onSaved={() => {
            setDiscoverKey((n) => n + 1);
            setTab("discover");
          }}
        />
      )}
    </div>
  );
}
