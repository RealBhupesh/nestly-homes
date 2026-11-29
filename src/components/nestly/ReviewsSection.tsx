import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { BadgeCheck, Home, MessageCircle } from "lucide-react";
import {
  deleteMyReview,
  getMyReviewContext,
  listListingReviews,
  replyToReview,
  upsertMyReview,
  REVIEW_EDIT_WINDOW_DAYS,
  type Eligibility,
  type ReviewSummary,
  type ReviewView,
  type VerifiedBasis,
} from "@/lib/reviews.functions";
import { useAuth } from "@/hooks/use-auth";
import { submitReport, type ReportTarget } from "@/lib/reports.functions";
import { shortOwnerName } from "@/lib/listings-data";

const REPORT_REASONS: Record<ReportTarget, string[]> = {
  listing: [
    "Fake or misleading listing",
    "Already rented / sold",
    "Wrong price or details",
    "Broker posing as owner",
    "Scam or asked for advance payment",
    "Offensive content",
  ],
  review: [
    "Spam or advertising",
    "Fake review",
    "Offensive or abusive",
    "Shares private information",
  ],
  user: ["Harassment", "Scam", "Impersonation", "Spam"],
  message: ["Harassment", "Scam", "Spam", "Offensive content"],
};

/** Modal to report a listing / review / user / message to moderators. */
export function ReportDialog({
  open,
  onClose,
  targetType,
  targetId,
  targetLabel,
}: {
  open: boolean;
  onClose: () => void;
  targetType: ReportTarget;
  targetId: string;
  targetLabel?: string;
}) {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const href = useRouterState({ select: (s) => s.location.href });
  const send = useServerFn(submitReport);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    setReason("");
    setDetails("");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const text = [reason, details.trim()].filter(Boolean).join(" — ").slice(0, 1000);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (text.length < 3) {
      toast.warning("Pick a reason or describe the problem");
      return;
    }
    setBusy(true);
    try {
      const res = await send({ data: { targetType, targetId, reason: text } });
      toast.success(
        res.duplicate
          ? "You've already reported this — we're on it."
          : "Thanks — our team will review this report.",
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit the report");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Report ${targetType}`}
      className="fixed inset-0 z-[95] flex items-end justify-center p-0 sm:items-center sm:p-4"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-ink/50 backdrop-blur-sm"
      />
      <div
        className="relative z-10 w-full rounded-t-3xl bg-background p-5 shadow-2xl sm:max-w-md sm:rounded-3xl"
        style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink/50">
              Report {targetType}
            </p>
            {targetLabel && (
              <h3 className="mt-1 truncate font-display text-lg font-semibold text-ink">
                {targetLabel}
              </h3>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-ink/10 text-ink hover:bg-ink/[0.04]"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {!loading && !user ? (
          <div className="mt-4 rounded-2xl border border-dashed border-ink/[0.12] p-4 text-center">
            <p className="text-sm text-ink/70">
              Sign in so our moderators can follow up on your report.
            </p>
            <button
              type="button"
              onClick={() => navigate({ to: "/auth", search: { redirect: href } as never })}
              className="mt-3 inline-flex rounded-full bg-ink px-4 py-2 text-xs font-semibold text-background"
            >
              Sign in to report
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              {REPORT_REASONS[targetType].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason((cur) => (cur === r ? "" : r))}
                  aria-pressed={reason === r}
                  className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                    reason === r
                      ? "border-ink bg-ink text-background"
                      : "border-ink/10 text-ink/75 hover:border-ink/30"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value.slice(0, 900))}
              rows={3}
              placeholder="Anything else we should know? (optional)"
              className="w-full resize-none rounded-xl border border-ink/10 bg-background p-3 text-[14px] text-ink outline-none focus:border-ink/40"
            />
            <button
              type="submit"
              disabled={busy || text.length < 3}
              className="inline-flex h-11 w-full items-center justify-center rounded-full bg-ink px-4 text-[13.5px] font-semibold text-background hover:brightness-110 disabled:opacity-50"
            >
              {busy ? "Sending…" : "Submit report"}
            </button>
            <p className="text-center text-[11px] text-ink/50">
              Reports are confidential. The other person won't see who reported them.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

function StarRow({
  value,
  onChange,
  size = 18,
  label,
}: {
  value: number;
  onChange?: (n: number) => void;
  size?: number;
  label?: string;
}) {
  const [hover, setHover] = useState(0);
  const show = hover || value;
  const interactive = Boolean(onChange);
  return (
    <div
      className="inline-flex items-center gap-0.5"
      role={interactive ? "radiogroup" : "img"}
      aria-label={interactive ? label : `${value} out of 5 stars`}
      onMouseLeave={interactive ? () => setHover(0) : undefined}
    >
      {[1, 2, 3, 4, 5].map((n) =>
        interactive ? (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            onMouseEnter={() => setHover(n)}
            onClick={() => onChange!(value === n ? 0 : n)}
            className="cursor-pointer transition hover:scale-110"
          >
            <Star filled={n <= show} size={size} />
          </button>
        ) : (
          <span key={n} aria-hidden>
            <Star filled={n <= show} size={size} />
          </span>
        ),
      )}
    </div>
  );
}

function Star({ filled, size }: { filled: boolean; size: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={filled ? "fill-coral" : "fill-ink/15"}
    >
      <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9L12 2.5z" />
    </svg>
  );
}

function timeAgo(iso: string): string {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.round(mo / 12)}y ago`;
}

const BASIS_BADGE: Record<VerifiedBasis, { label: string; title: string }> = {
  tour: { label: "Verified visit", title: "Toured this home through Nestly" },
  offer: { label: "Verified tenant", title: "Had an accepted offer on Nestly" },
  conversation: {
    label: "Chatted with owner",
    title: "Messaged the owner on Nestly and got a reply",
  },
};

function BasisBadge({ basis }: { basis: VerifiedBasis | null }) {
  if (!basis) return null;
  const b = BASIS_BADGE[basis];
  const strong = basis !== "conversation";
  return (
    <span
      title={b.title}
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
        strong ? "bg-teal/15 text-teal" : "bg-ink/[0.06] text-ink/60"
      }`}
    >
      {strong ? (
        <BadgeCheck className="h-3 w-3" aria-hidden />
      ) : (
        <MessageCircle className="h-3 w-3" aria-hidden />
      )}
      {b.label}
    </span>
  );
}

const SUB_RATINGS = [
  { key: "rating_owner", form: "ratingOwner", label: "Owner behaviour" },
  { key: "rating_accuracy", form: "ratingAccuracy", label: "Accuracy vs listing" },
  { key: "rating_maintenance", form: "ratingMaintenance", label: "Maintenance" },
] as const;

type FormState = {
  rating: number;
  title: string;
  body: string;
  ratingOwner: number;
  ratingAccuracy: number;
  ratingMaintenance: number;
  ratingDeposit: number;
  isPastTenant: boolean;
};

const EMPTY_FORM: FormState = {
  rating: 0,
  title: "",
  body: "",
  ratingOwner: 0,
  ratingAccuracy: 0,
  ratingMaintenance: 0,
  ratingDeposit: 0,
  isPastTenant: false,
};

function formFrom(r: ReviewView): FormState {
  return {
    rating: r.rating,
    title: r.title ?? "",
    body: r.body,
    ratingOwner: r.rating_owner ?? 0,
    ratingAccuracy: r.rating_accuracy ?? 0,
    ratingMaintenance: r.rating_maintenance ?? 0,
    ratingDeposit: r.rating_deposit ?? 0,
    isPastTenant: r.is_past_tenant,
  };
}

type MyContext = {
  eligibility: Eligibility;
  myReview: ReviewView | null;
  editableUntil: string | null;
  canEdit: boolean;
};

export function ReviewsSection({ listingId }: { listingId: string }) {
  const listFn = useServerFn(listListingReviews);
  const ctxFn = useServerFn(getMyReviewContext);
  const saveFn = useServerFn(upsertMyReview);
  const deleteFn = useServerFn(deleteMyReview);

  const [reviews, setReviews] = useState<ReviewView[] | null>(null);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [ctx, setCtx] = useState<MyContext | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState<ReviewView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listFn({ data: { listingId } });
      setReviews(res.reviews);
      setSummary(res.summary);
    } catch (e) {
      console.error(e);
      toast.error("Couldn't load reviews");
      setReviews([]);
      setSummary(null);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]);

  const loadCtx = useCallback(async () => {
    if (!userId) {
      setCtx(null);
      return;
    }
    setCtxLoading(true);
    try {
      const res = await ctxFn({ data: { listingId } });
      setCtx(res);
    } catch {
      setCtx(null);
    } finally {
      setCtxLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId, userId]);

  useEffect(() => {
    let alive = true;
    supabase.auth.getUser().then(({ data }) => {
      if (alive) setUserId(data.user?.id ?? null);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      if (alive) setUserId(session?.user?.id ?? null);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadCtx();
  }, [loadCtx]);

  const myReview = ctx?.myReview ?? null;
  const isOwner = Boolean(ctx?.eligibility.isOwner);

  useEffect(() => {
    if (!editing) setForm(myReview ? formFrom(myReview) : EMPTY_FORM);
  }, [myReview, editing]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || busy) return;
    if (form.rating < 1) return void toast.warning("Pick an overall rating");
    if (form.body.trim().length < 4) return void toast.warning("Say a bit more");
    setBusy(true);
    try {
      const orNull = (n: number) => (n >= 1 ? n : null);
      const res = await saveFn({
        data: {
          listingId,
          rating: form.rating,
          title: form.title.trim() || null,
          body: form.body.trim(),
          ratingOwner: orNull(form.ratingOwner),
          ratingAccuracy: orNull(form.ratingAccuracy),
          ratingMaintenance: orNull(form.ratingMaintenance),
          ratingDeposit: form.isPastTenant ? orNull(form.ratingDeposit) : null,
          isPastTenant: form.isPastTenant,
        },
      });
      toast.success(res.updated ? "Review updated" : "Review posted");
      setEditing(false);
      await Promise.all([load(), loadCtx()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save your review");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!myReview) return;
    if (!confirm("Delete your review?")) return;
    try {
      await deleteFn({ data: { listingId } });
      toast.success("Review deleted");
      setEditing(false);
      await Promise.all([load(), loadCtx()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete your review");
    }
  };

  const list = reviews ?? [];
  const count = summary?.count ?? list.length;
  const avg = summary?.avg ?? 0;
  const dist = useMemo(
    () =>
      [5, 4, 3, 2, 1].map((n) => ({
        n,
        pct:
          list.length === 0
            ? 0
            : Math.round((list.filter((r) => r.rating === n).length / list.length) * 100),
      })),
    [list],
  );
  const subAverages: [string, number | null][] = summary
    ? [
        ["Owner behaviour", summary.owner],
        ["Accuracy vs listing", summary.accuracy],
        ["Maintenance", summary.maintenance],
        ["Deposit returned fairly", summary.deposit],
      ]
    : [];

  const showForm = Boolean(userId && !isOwner && (ctx?.eligibility.eligible || myReview));
  const readOnlyMine = Boolean(myReview && !editing);
  const canEdit = Boolean(ctx?.canEdit);

  return (
    <section className="mt-16 border-t border-ink/[0.06] pt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl font-semibold text-ink">Reviews</h2>
        {count > 0 && (
          <div className="flex items-center gap-2 text-sm text-ink/70">
            <StarRow value={Math.round(avg)} size={14} />
            <span className="tabular font-semibold text-ink">{avg.toFixed(1)}</span>
            <span>· {count}</span>
          </div>
        )}
      </div>
      <p className="mt-1 text-[12.5px] text-ink/55">
        Only people who toured this home, chatted with the owner, or rented it through Nestly can
        leave a review.
      </p>

      <div className="mt-6 grid gap-8 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* Summary + form */}
        <div className="space-y-6">
          {count > 0 && (
            <div className="rounded-2xl border border-ink/[0.08] bg-background p-4">
              <div className="tabular font-display text-3xl font-semibold text-ink">
                {avg.toFixed(1)}
              </div>
              <div className="mt-1">
                <StarRow value={Math.round(avg)} size={14} />
              </div>
              <div className="mt-1 text-[11.5px] text-ink/55">
                Based on {count} review{count === 1 ? "" : "s"}
                {summary && summary.verifiedCount > 0 && ` · ${summary.verifiedCount} verified`}
              </div>
              <ul className="mt-4 space-y-1.5">
                {dist.map((d) => (
                  <li key={d.n} className="flex items-center gap-2 text-[11.5px] text-ink/60">
                    <span className="w-3 tabular">{d.n}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.06]">
                      <span
                        className="block h-full rounded-full bg-coral"
                        style={{ width: `${d.pct}%` }}
                      />
                    </span>
                    <span className="w-8 text-right tabular">{d.pct}%</span>
                  </li>
                ))}
              </ul>
              {subAverages.some(([, v]) => v != null) && (
                <ul className="mt-4 space-y-1 border-t border-ink/[0.06] pt-3 text-[11.5px] text-ink/60">
                  {subAverages
                    .filter(([, v]) => v != null)
                    .map(([label, v]) => (
                      <li key={label} className="flex justify-between">
                        <span>{label}</span>
                        <span className="font-semibold text-ink tabular">
                          {(v as number).toFixed(1)}
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}

          {!userId ? (
            <div className="rounded-2xl border border-dashed border-ink/[0.12] bg-background p-4 text-center">
              <p className="text-sm text-ink/70">Sign in to leave a review.</p>
              <Link
                to="/auth"
                search={
                  {
                    redirect: typeof window !== "undefined" ? window.location.pathname : undefined,
                  } as never
                }
                className="mt-3 inline-flex rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-cream shadow-tactile hover:-translate-y-0.5 hover:shadow-lift"
              >
                Sign in
              </Link>
            </div>
          ) : ctxLoading && !ctx ? (
            <div className="h-32 animate-pulse rounded-2xl bg-ink/[0.05]" />
          ) : isOwner ? (
            <div className="rounded-2xl border border-dashed border-ink/[0.12] bg-background p-4 text-[13px] text-ink/70">
              This is your listing. You can post one public reply under each review.
            </div>
          ) : !showForm ? (
            <div className="rounded-2xl border border-dashed border-ink/[0.12] bg-background p-4 text-[13px] text-ink/70">
              <p className="font-semibold text-ink">Reviews are for real visitors</p>
              <p className="mt-1">
                {ctx?.eligibility.reason ??
                  "Book a tour or message the owner first — once you've visited or heard back, you can review."}
              </p>
            </div>
          ) : (
            <form
              onSubmit={submit}
              className="rounded-2xl border border-ink/[0.08] bg-background p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">
                  {readOnlyMine ? "Your review" : myReview ? "Edit review" : "Write a review"}
                </p>
                {readOnlyMine && canEdit && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="text-[11.5px] font-medium text-ink/60 hover:text-ink"
                  >
                    Edit
                  </button>
                )}
              </div>
              {ctx?.eligibility.basis && (
                <div className="mt-2">
                  <BasisBadge basis={ctx.eligibility.basis} />
                </div>
              )}

              <fieldset disabled={readOnlyMine} className="contents">
                <div className="mt-3">
                  <p className="text-[12px] font-medium text-ink/70">Overall</p>
                  <StarRow
                    value={form.rating}
                    onChange={readOnlyMine ? undefined : (n) => set("rating", n)}
                    label="Overall rating"
                  />
                </div>

                <div className="mt-3 space-y-2">
                  {SUB_RATINGS.map((s) => (
                    <div key={s.key} className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-ink/65">{s.label}</span>
                      <StarRow
                        size={14}
                        value={form[s.form]}
                        onChange={readOnlyMine ? undefined : (n) => set(s.form, n)}
                        label={s.label}
                      />
                    </div>
                  ))}
                  <label className="mt-1 flex items-center gap-2 text-[12px] text-ink/70">
                    <input
                      type="checkbox"
                      checked={form.isPastTenant}
                      onChange={(e) => set("isPastTenant", e.target.checked)}
                      className="h-4 w-4 rounded border-ink/20"
                    />
                    I rented and lived in this home
                  </label>
                  {form.isPastTenant && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] text-ink/65">Deposit returned fairly</span>
                      <StarRow
                        size={14}
                        value={form.ratingDeposit}
                        onChange={readOnlyMine ? undefined : (n) => set("ratingDeposit", n)}
                        label="Deposit returned fairly"
                      />
                    </div>
                  )}
                </div>

                <label className="sr-only" htmlFor="review-title">
                  Summary
                </label>
                <input
                  id="review-title"
                  value={form.title}
                  onChange={(e) => set("title", e.target.value.slice(0, 100))}
                  placeholder="Summary (optional)"
                  className="mt-3 w-full rounded-lg border border-ink/[0.1] bg-background px-3 py-2 text-sm placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-70"
                />
                <label className="sr-only" htmlFor="review-body">
                  Review
                </label>
                <textarea
                  id="review-body"
                  value={form.body}
                  onChange={(e) => set("body", e.target.value.slice(0, 2000))}
                  rows={4}
                  placeholder="What was your experience with this place and the owner?"
                  className="mt-2 w-full resize-none rounded-lg border border-ink/[0.1] bg-background px-3 py-2 text-sm placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-70"
                />
              </fieldset>
              {!readOnlyMine && (
                <div className="mt-1 text-right text-[11px] text-ink/40 tabular">
                  {form.body.length}/2000
                </div>
              )}
              {myReview && (
                <p className="mt-2 text-[11px] text-ink/45">
                  {canEdit && ctx?.editableUntil
                    ? `You can edit this review until ${new Date(ctx.editableUntil).toLocaleDateString("en-IN")}.`
                    : `Reviews can only be edited for ${REVIEW_EDIT_WINDOW_DAYS} days after posting.`}
                </p>
              )}

              <div className="mt-3 flex items-center justify-between">
                {myReview ? (
                  <button
                    type="button"
                    onClick={remove}
                    className="text-[11.5px] font-medium text-primary hover:underline"
                  >
                    Delete
                  </button>
                ) : (
                  <span />
                )}
                {!readOnlyMine && (
                  <div className="flex gap-2">
                    {myReview && editing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          setForm(formFrom(myReview));
                        }}
                        className="rounded-full px-3 py-1.5 text-xs font-medium text-ink/60 hover:text-ink"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-cream shadow-tactile transition hover:-translate-y-0.5 hover:shadow-lift disabled:opacity-50"
                    >
                      {busy ? "Posting…" : myReview ? "Save" : "Post review"}
                    </button>
                  </div>
                )}
              </div>
            </form>
          )}
        </div>

        {/* Feed */}
        <div>
          {loading ? (
            <div className="grid gap-3">
              {[0, 1].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-2xl bg-ink/[0.05]" />
              ))}
            </div>
          ) : list.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-ink/[0.12] p-8 text-center">
              <p className="font-display text-lg font-semibold text-ink">No reviews yet</p>
              <p className="mt-1 text-sm text-ink/55">
                Reviews appear here once visitors and tenants share their experience.
              </p>
            </div>
          ) : (
            <ul className="space-y-4">
              {list.map((r) => (
                <ReviewItem
                  key={r.id}
                  r={r}
                  isMine={r.user_id === userId}
                  canReply={isOwner}
                  onReport={() => setReporting(r)}
                  onReplied={load}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
      <ReportDialog
        open={reporting !== null}
        onClose={() => setReporting(null)}
        targetType="review"
        targetId={reporting?.id ?? ""}
        targetLabel={reporting ? reporting.title || reporting.body.slice(0, 60) : undefined}
      />
    </section>
  );
}

function ReviewItem({
  r,
  isMine,
  canReply,
  onReport,
  onReplied,
}: {
  r: ReviewView;
  isMine: boolean;
  canReply: boolean;
  onReport: () => void;
  onReplied: () => Promise<void> | void;
}) {
  const replyFn = useServerFn(replyToReview);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState(r.owner_reply ?? "");
  const [busy, setBusy] = useState(false);
  const name = r.reviewer_name ? shortOwnerName(r.reviewer_name) : "Anonymous";
  const subs = [
    ["Owner", r.rating_owner],
    ["Accuracy", r.rating_accuracy],
    ["Maintenance", r.rating_maintenance],
    ["Deposit", r.rating_deposit],
  ].filter(([, v]) => v != null) as [string, number][];

  const saveReply = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await replyFn({ data: { reviewId: r.id, body: reply.trim() } });
      toast.success(reply.trim() ? "Reply posted" : "Reply removed");
      setReplying(false);
      await onReplied();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save your reply");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-2xl border border-ink/[0.08] bg-background p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          {r.reviewer_avatar ? (
            <img src={r.reviewer_avatar} alt="" className="h-9 w-9 rounded-full object-cover" />
          ) : (
            <div className="grid h-9 w-9 place-items-center rounded-full bg-ink font-display text-xs font-semibold text-background">
              {name.charAt(0).toUpperCase()}
            </div>
          )}
          <div>
            <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-ink">
              {name}
              {isMine && (
                <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  You
                </span>
              )}
              <BasisBadge basis={r.verified_basis} />
              {r.is_past_tenant && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[10px] font-semibold text-ink/60">
                  <Home className="h-3 w-3" aria-hidden /> Lived here
                </span>
              )}
            </p>
            <div className="mt-0.5 flex items-center gap-2">
              <StarRow value={r.rating} size={12} />
              <span className="text-[11px] text-ink/50">{timeAgo(r.created_at)}</span>
            </div>
          </div>
        </div>
        {!isMine && (
          <button
            type="button"
            onClick={onReport}
            className="shrink-0 rounded-full px-2 py-1 text-[11px] font-medium text-ink/45 hover:bg-ink/[0.04] hover:text-ink"
          >
            Report
          </button>
        )}
      </div>
      {r.title && <p className="mt-3 text-sm font-semibold text-ink">{r.title}</p>}
      <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink/75">{r.body}</p>
      {subs.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-ink/55">
          {subs.map(([label, v]) => (
            <span key={label}>
              {label} <span className="font-semibold text-ink tabular">{v}/5</span>
            </span>
          ))}
        </p>
      )}

      {r.owner_reply && !replying && (
        <div className="mt-3 rounded-xl bg-ink/[0.03] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">
            Owner's reply
            {r.owner_reply_at && (
              <span className="ml-1 font-normal normal-case tracking-normal">
                · {timeAgo(r.owner_reply_at)}
              </span>
            )}
          </p>
          <p className="mt-1 whitespace-pre-line text-[13px] text-ink/75">{r.owner_reply}</p>
        </div>
      )}

      {canReply && !replying && (
        <button
          type="button"
          onClick={() => setReplying(true)}
          className="mt-3 text-[12px] font-medium text-primary hover:underline"
        >
          {r.owner_reply ? "Edit your reply" : "Reply publicly"}
        </button>
      )}
      {canReply && replying && (
        <form onSubmit={saveReply} className="mt-3">
          <label htmlFor={`reply-${r.id}`} className="sr-only">
            Your public reply
          </label>
          <textarea
            id={`reply-${r.id}`}
            value={reply}
            onChange={(e) => setReply(e.target.value.slice(0, 1500))}
            rows={3}
            placeholder="Respond politely and factually. Everyone can see this."
            className="w-full resize-none rounded-lg border border-ink/[0.1] bg-background px-3 py-2 text-sm placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setReplying(false);
                setReply(r.owner_reply ?? "");
              }}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-ink/60 hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-cream disabled:opacity-50"
            >
              {busy ? "Saving…" : "Post reply"}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
