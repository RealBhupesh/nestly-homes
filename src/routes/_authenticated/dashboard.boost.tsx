import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Receipt, Sparkles } from "lucide-react";
import { z } from "zod";
import {
  createBoostOrder,
  getBoostOverview,
  verifyBoostPayment,
  type BoostOverview,
} from "@/lib/boosts.functions";
import { BOOST_PLANS, PRICES_INCLUDE_GST, formatPaise } from "@/lib/pricing";
import { openCheckout } from "@/lib/razorpay-checkout";
import { pageHead, SITE_NAME } from "@/lib/site";
import {
  ComingSoon,
  PageHeader,
  StatusPill,
  fmtDate,
  fmtDateTime,
  primaryBtn,
} from "@/components/money/MoneyUI";

export const Route = createFileRoute("/_authenticated/dashboard/boost")({
  validateSearch: z.object({ listingId: z.string().uuid().optional() }),
  head: () =>
    pageHead({
      title: "Boost a listing",
      description: "Feature your listing at the top of search results on Nestly.",
      path: "/dashboard/boost",
    }),
  component: BoostPage,
});

const PAYMENT_TONE = { paid: "ok", created: "muted", failed: "bad", refunded: "warn" } as const;

function BoostPage() {
  const search = Route.useSearch();
  const load = useServerFn(getBoostOverview);
  const createOrder = useServerFn(createBoostOrder);
  const verify = useServerFn(verifyBoostPayment);

  const [data, setData] = useState<BoostOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listingId, setListingId] = useState<string>(search.listingId ?? "");
  const [planId, setPlanId] = useState<string>(BOOST_PLANS[0].id);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const res = await load();
      setData(res);
      setLoadError(null);
      setListingId((cur) => {
        if (cur && res.listings.some((l) => l.id === cur && l.status === "published")) return cur;
        return res.listings.find((l) => l.status === "published")?.id ?? "";
      });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't load boosts.");
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const published = useMemo(
    () => (data?.listings ?? []).filter((l) => l.status === "published"),
    [data],
  );
  const selected = published.find((l) => l.id === listingId);
  const plan = BOOST_PLANS.find((p) => p.id === planId)!;

  async function pay() {
    if (!selected) return;
    setBusy(true);
    try {
      const order = await createOrder({ data: { listingId: selected.id, planId } });
      const result = await openCheckout({
        keyId: order.keyId,
        orderId: order.orderId,
        amountPaise: order.amountPaise,
        currency: order.currency,
        name: SITE_NAME,
        description: order.description,
        prefillEmail: order.prefillEmail,
      });
      if (result.status === "dismissed") {
        toast("Payment cancelled. You haven't been charged.");
      } else if (result.status === "failed") {
        toast.error(result.message);
      } else {
        const v = await verify({
          data: {
            orderId: result.response.razorpay_order_id,
            paymentId: result.response.razorpay_payment_id,
            signature: result.response.razorpay_signature,
          },
        });
        toast.success(
          v.endsAt ? `Boost live until ${fmtDate(v.endsAt)}` : "Payment received. Boost activated.",
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Payment failed.");
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Visibility"
        title="Boost a listing"
        intro="Boosted listings are marked Featured and shown first where Nestly highlights featured homes. A boost doesn't guarantee enquiries."
      />

      {loadError && (
        <p
          role="alert"
          className="rounded-2xl border border-coral/30 bg-coral/5 p-4 text-sm text-coral"
        >
          {loadError}
        </p>
      )}
      {!data && !loadError && <p className="py-10 text-center text-sm text-ink/40">Loading…</p>}

      {data && !data.paymentsEnabled && (
        <ComingSoon title="Payments aren't enabled yet">
          Boosts will be available once online payments are switched on. Your listings stay live in
          the meantime.
        </ComingSoon>
      )}
      {data && data.paymentsEnabled && data.unavailable && (
        <ComingSoon title="Boosts are coming soon" />
      )}

      {data && data.paymentsEnabled && !data.unavailable && (
        <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="space-y-6 rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">1. Choose a listing</h2>
              {published.length === 0 ? (
                <p className="mt-2 text-sm text-ink/55">
                  You don't have any published listings.{" "}
                  <Link to="/dashboard" className="font-medium text-ink underline">
                    Publish one first
                  </Link>
                  .
                </p>
              ) : (
                <div className="mt-3 grid gap-2" role="radiogroup" aria-label="Listing">
                  {published.map((l) => (
                    <label
                      key={l.id}
                      className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-[14px] ${listingId === l.id ? "border-ink bg-background" : "border-border/70"}`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="radio"
                          name="listing"
                          value={l.id}
                          checked={listingId === l.id}
                          onChange={() => setListingId(l.id)}
                        />
                        <span className="truncate text-ink">{l.title}</span>
                        <span className="hidden text-ink/45 sm:inline">· {l.city}</span>
                      </span>
                      {l.activeUntil ? (
                        <StatusPill tone="ok">Boosted until {fmtDate(l.activeUntil)}</StatusPill>
                      ) : l.is_featured ? (
                        <StatusPill tone="muted">Featured</StatusPill>
                      ) : null}
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h2 className="text-[15px] font-semibold text-ink">2. Choose a plan</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Plan">
                {BOOST_PLANS.map((p) => (
                  <label
                    key={p.id}
                    className={`cursor-pointer rounded-2xl border p-4 ${planId === p.id ? "border-ink bg-background" : "border-border/70"}`}
                  >
                    <span className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-[14px] font-medium text-ink">
                        <input
                          type="radio"
                          name="plan"
                          value={p.id}
                          checked={planId === p.id}
                          onChange={() => setPlanId(p.id)}
                        />
                        {p.label}
                      </span>
                      <span className="text-[15px] font-semibold text-ink">
                        {formatPaise(p.amountPaise)}
                      </span>
                    </span>
                    <span className="mt-1.5 block text-[12.5px] text-ink/55">{p.blurb}</span>
                  </label>
                ))}
              </div>
              <p className="mt-2 text-[11.5px] text-ink/45">
                {PRICES_INCLUDE_GST ? "Prices include applicable taxes." : "Prices exclude GST."} If
                the listing is already boosted, the new days are added after the current boost ends.
              </p>
            </div>
          </div>

          <aside className="h-fit space-y-4 rounded-2xl border border-border/70 bg-card p-5">
            <h2 className="text-[15px] font-semibold text-ink">Summary</h2>
            <dl className="space-y-2 text-[13px]">
              <div className="flex justify-between gap-2">
                <dt className="text-ink/55">Listing</dt>
                <dd className="truncate text-right text-ink">{selected?.title ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink/55">Duration</dt>
                <dd className="text-ink">{plan.days} days</dd>
              </div>
              <div className="flex justify-between gap-2 border-t border-border/70 pt-2 text-[15px] font-semibold">
                <dt>Total</dt>
                <dd>{formatPaise(plan.amountPaise)}</dd>
              </div>
            </dl>
            <button onClick={pay} disabled={!selected || busy} className={`${primaryBtn} w-full`}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Pay securely with Razorpay
            </button>
            <p className="text-[11.5px] leading-snug text-ink/45">
              UPI, cards and netbanking via Razorpay. Nestly never sees your card details.
            </p>
          </aside>
        </section>
      )}

      {data && !data.unavailable && (data.boosts.length > 0 || data.payments.length > 0) && (
        <section className="space-y-6">
          {data.boosts.length > 0 && (
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Boost history</h2>
              <ul className="mt-3 divide-y divide-border/70 rounded-2xl border border-border/70 bg-card">
                {data.boosts.map((b) => {
                  const active = new Date(b.ends_at).getTime() > Date.now();
                  return (
                    <li
                      key={b.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]"
                    >
                      <span className="min-w-0">
                        <span className="text-ink">{b.listing_title ?? "Listing"}</span>
                        <span className="ml-2 text-ink/45">
                          {fmtDate(b.starts_at)} → {fmtDate(b.ends_at)}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <StatusPill tone="muted">{b.source}</StatusPill>
                        {active ? (
                          <StatusPill tone="ok">
                            <CheckCircle2 className="mr-1 h-3 w-3" /> Active
                          </StatusPill>
                        ) : (
                          <StatusPill tone="muted">Ended</StatusPill>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {data.payments.length > 0 && (
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Payments & receipts</h2>
              <ul className="mt-3 divide-y divide-border/70 rounded-2xl border border-border/70 bg-card">
                {data.payments.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]"
                  >
                    <span className="min-w-0">
                      <span className="text-ink">
                        {p.metadata?.listingTitle ?? "Boost"} · {formatPaise(p.amount_paise)}
                      </span>
                      <span className="ml-2 text-ink/45">{fmtDateTime(p.created_at)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusPill tone={PAYMENT_TONE[p.status]}>{p.status}</StatusPill>
                      {p.status === "paid" && (
                        <Link
                          to={"/receipt/boost/$paymentId" as never}
                          params={{ paymentId: p.id } as never}
                          className="inline-flex items-center gap-1 text-[12px] font-medium text-ink underline-offset-2 hover:underline"
                        >
                          <Receipt className="h-3.5 w-3.5" /> Receipt
                        </Link>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
