import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ChevronDown, FileSignature, HandCoins, Loader2, X } from "lucide-react";
import {
  acceptOffer,
  counterOffer,
  declineOffer,
  listOffers,
  makeOffer,
  withdrawOffer,
  type ListOffersResult,
  type OfferRow,
} from "@/lib/offers.functions";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const money = (n: number | null | undefined) => (n == null ? "—" : `₹${inr.format(n)}`);

const STATUS_STYLE: Record<OfferRow["status"], string> = {
  pending: "bg-amber-500/12 text-amber-700",
  countered: "bg-ink/[0.06] text-ink/60",
  accepted: "bg-emerald-500/12 text-emerald-700",
  declined: "bg-ink/[0.06] text-ink/55",
  withdrawn: "bg-ink/[0.06] text-ink/55",
  expired: "bg-ink/[0.06] text-ink/55",
};

function fmtDate(iso: string | null) {
  if (!iso) return null;
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function OfferTerms({ offer }: { offer: OfferRow }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12.5px]">
      <dt className="text-ink/50">Rent</dt>
      <dd className="font-semibold text-ink">{money(offer.rent)}/mo</dd>
      <dt className="text-ink/50">Deposit</dt>
      <dd className="text-ink">{money(offer.deposit)}</dd>
      {offer.move_in && (
        <>
          <dt className="text-ink/50">Move-in</dt>
          <dd className="text-ink">{fmtDate(offer.move_in)}</dd>
        </>
      )}
      {offer.duration_months && (
        <>
          <dt className="text-ink/50">Duration</dt>
          <dd className="text-ink">{offer.duration_months} months</dd>
        </>
      )}
    </dl>
  );
}

interface FormState {
  rent: string;
  deposit: string;
  moveIn: string;
  duration: string;
  message: string;
}

function OfferForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: FormState;
  submitLabel: string;
  busy: boolean;
  onSubmit: (f: FormState) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState(initial);
  const field =
    "mt-1 h-10 w-full rounded-xl border border-ink/10 bg-background px-3 text-[13.5px] text-ink outline-none focus:border-ink/40";
  const lbl = "text-[11px] font-semibold uppercase tracking-wider text-ink/45";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(f);
      }}
      className="space-y-3"
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={lbl}>Rent / month (₹)</span>
          <input
            required
            inputMode="numeric"
            value={f.rent}
            onChange={(e) => setF({ ...f, rent: e.target.value.replace(/\D/g, "") })}
            className={field}
          />
        </label>
        <label className="block">
          <span className={lbl}>Deposit (₹)</span>
          <input
            inputMode="numeric"
            value={f.deposit}
            onChange={(e) => setF({ ...f, deposit: e.target.value.replace(/\D/g, "") })}
            className={field}
          />
        </label>
        <label className="block">
          <span className={lbl}>Move-in</span>
          <input
            type="date"
            value={f.moveIn}
            onChange={(e) => setF({ ...f, moveIn: e.target.value })}
            className={field}
          />
        </label>
        <label className="block">
          <span className={lbl}>Months</span>
          <input
            inputMode="numeric"
            value={f.duration}
            placeholder="11"
            onChange={(e) =>
              setF({ ...f, duration: e.target.value.replace(/\D/g, "").slice(0, 2) })
            }
            className={field}
          />
        </label>
      </div>
      <label className="block">
        <span className={lbl}>Note (optional)</span>
        <textarea
          rows={2}
          value={f.message}
          onChange={(e) => setF({ ...f, message: e.target.value.slice(0, 1000) })}
          className="mt-1 w-full resize-none rounded-xl border border-ink/10 bg-background p-2.5 text-[13.5px] text-ink outline-none focus:border-ink/40"
        />
      </label>
      <p className="text-[11.5px] text-ink/50">
        An offer isn't binding. Never pay a token or deposit before visiting and signing an
        agreement.
      </p>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || !f.rent}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-4 text-[12.5px] font-semibold text-background hover:brightness-110 disabled:opacity-50"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-9 rounded-full border border-ink/12 px-4 text-[12.5px] font-medium text-ink hover:bg-ink/[0.04]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function toPayload(f: FormState) {
  return {
    rent: Number(f.rent),
    deposit: f.deposit ? Number(f.deposit) : null,
    moveIn: f.moveIn || null,
    durationMonths: f.duration ? Number(f.duration) : null,
    message: f.message.trim() || undefined,
  };
}

/**
 * Offer strip for an inbox conversation: current offer + actions, history,
 * and a "Make an offer" form for the renter. `refreshKey` lets the parent
 * reload it when an offer message arrives in realtime.
 */
export function OfferPanel({
  conversationId,
  userId,
  refreshKey,
}: {
  conversationId: string;
  userId: string;
  refreshKey?: number;
}) {
  const fetchOffers = useServerFn(listOffers);
  const make = useServerFn(makeOffer);
  const counter = useServerFn(counterOffer);
  const accept = useServerFn(acceptOffer);
  const decline = useServerFn(declineOffer);
  const withdraw = useServerFn(withdrawOffer);

  const [state, setState] = useState<ListOffersResult | null>(null);
  const [error, setError] = useState(false);
  const [mode, setMode] = useState<"none" | "make" | "counter">("none");
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(false);
      setState(await fetchOffers({ data: { conversationId } }));
    } catch {
      setError(true);
    }
  }, [conversationId, fetchOffers]);

  useEffect(() => {
    setState(null);
    setMode("none");
    setShowHistory(false);
    load();
  }, [conversationId, refreshKey, load]);

  const offers = useMemo(() => (state && !state.unavailable ? state.offers : []), [state]);
  const pending = useMemo(
    () => [...offers].reverse().find((o) => o.status === "pending"),
    [offers],
  );
  const accepted = useMemo(
    () => [...offers].reverse().find((o) => o.status === "accepted"),
    [offers],
  );
  const latest = offers[offers.length - 1];

  if (error || !state) return null;
  if (state.unavailable) return null;

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setMode("none");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const isSeeker = state.role === "seeker";
  const base: FormState = {
    rent: String(pending?.rent ?? latest?.rent ?? state.listing?.price ?? ""),
    deposit: String(pending?.deposit ?? latest?.deposit ?? state.listing?.deposit ?? ""),
    moveIn: pending?.move_in ?? latest?.move_in ?? "",
    duration: String(pending?.duration_months ?? latest?.duration_months ?? ""),
    message: "",
  };

  return (
    <div className="border-t border-border/60 bg-card px-3 py-2.5">
      {mode !== "none" ? (
        <div className="rounded-2xl border border-ink/[0.08] bg-background p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[13px] font-semibold text-ink">
              {mode === "make" ? "Make an offer" : "Counter-offer"}
            </p>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setMode("none")}
              className="grid h-7 w-7 place-items-center rounded-full text-ink/50 hover:bg-ink/[0.05]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <OfferForm
            initial={base}
            busy={busy}
            submitLabel={mode === "make" ? "Send offer" : "Send counter"}
            onCancel={() => setMode("none")}
            onSubmit={(f) =>
              mode === "make"
                ? run(() => make({ data: { conversationId, ...toPayload(f) } }), "Offer sent")
                : run(
                    () => counter({ data: { offerId: pending!.id, ...toPayload(f) } }),
                    "Counter-offer sent",
                  )
            }
          />
        </div>
      ) : pending ? (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.05] p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
              <HandCoins className="h-4 w-4 text-amber-700" />
              {pending.created_by === userId ? "Your offer is waiting" : "Offer to review"}
            </p>
            <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-700">
              Pending
            </span>
          </div>
          <OfferTerms offer={pending} />
          {pending.message && <p className="mt-2 text-[12.5px] text-ink/70">“{pending.message}”</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {pending.created_by === userId ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(() => withdraw({ data: { offerId: pending.id } }), "Offer withdrawn")
                }
                className="h-9 rounded-full border border-ink/12 px-3.5 text-[12.5px] font-medium text-ink hover:bg-ink/[0.04] disabled:opacity-50"
              >
                Withdraw
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(() => accept({ data: { offerId: pending.id } }), "Offer accepted")
                  }
                  className="h-9 rounded-full bg-ink px-3.5 text-[12.5px] font-semibold text-background hover:brightness-110 disabled:opacity-50"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setMode("counter")}
                  className="h-9 rounded-full border border-ink/12 px-3.5 text-[12.5px] font-medium text-ink hover:bg-ink/[0.04] disabled:opacity-50"
                >
                  Counter
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(() => decline({ data: { offerId: pending.id } }), "Offer declined")
                  }
                  className="h-9 rounded-full border border-ink/12 px-3.5 text-[12.5px] font-medium text-ink/70 hover:bg-ink/[0.04] disabled:opacity-50"
                >
                  Decline
                </button>
              </>
            )}
          </div>
        </div>
      ) : accepted ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-ink">Offer accepted</p>
            <p className="text-[12px] text-ink/60">
              {money(accepted.rent)}/mo · {money(accepted.deposit)} deposit
            </p>
          </div>
          <a
            href={`/dashboard/agreements/new?conversationId=${encodeURIComponent(conversationId)}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-semibold text-background hover:brightness-110"
          >
            <FileSignature className="h-3.5 w-3.5" /> Create rent agreement
          </a>
        </div>
      ) : isSeeker ? (
        <button
          type="button"
          onClick={() => setMode("make")}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-ink/12 px-3 text-[12px] font-medium text-ink hover:bg-ink/[0.04]"
        >
          <HandCoins className="h-3.5 w-3.5" /> Make an offer
        </button>
      ) : offers.length === 0 ? null : (
        <p className="text-[12px] text-ink/55">No open offer right now.</p>
      )}

      {offers.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            aria-expanded={showHistory}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-ink/55 hover:text-ink"
          >
            Offer history ({offers.length})
            <ChevronDown className={`h-3 w-3 transition ${showHistory ? "rotate-180" : ""}`} />
          </button>
          {showHistory && (
            <ol className="mt-2 max-h-48 space-y-2 overflow-y-auto pr-1">
              {[...offers].reverse().map((o) => (
                <li key={o.id} className="rounded-xl border border-ink/[0.06] bg-background p-2.5">
                  <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-ink/50">
                    <span>
                      {o.created_by === userId ? "You" : "They"}
                      {o.parent_offer_id ? " countered" : " offered"} ·{" "}
                      {new Date(o.created_at).toLocaleDateString()}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold uppercase tracking-wider ${STATUS_STYLE[o.status]}`}
                    >
                      {o.status}
                    </span>
                  </div>
                  <OfferTerms offer={o} />
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
