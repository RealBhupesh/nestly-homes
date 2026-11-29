import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import { getPaymentReceipt } from "@/lib/boosts.functions";
import { BILLING, PRICES_INCLUDE_GST, formatPaise, getBoostPlan } from "@/lib/pricing";
import { pageHead } from "@/lib/site";
import { fmtDate, fmtDateTime, secondaryBtn } from "@/components/money/MoneyUI";

export const Route = createFileRoute("/_authenticated/receipt/boost/$paymentId")({
  head: () =>
    pageHead({
      title: "Payment receipt",
      description: "Receipt for a Nestly listing boost.",
      path: "/dashboard/boost",
    }),
  component: BoostReceipt,
});

type Data = Awaited<ReturnType<typeof getPaymentReceipt>>;

function BoostReceipt() {
  const { paymentId } = Route.useParams();
  const fetchReceipt = useServerFn(getPaymentReceipt);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchReceipt({ data: { paymentId } })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load the receipt."));
  }, [paymentId, fetchReceipt]);

  if (error)
    return (
      <Shell>
        <p role="alert" className="text-sm text-coral">
          {error}
        </p>
      </Shell>
    );
  if (!data) return <Shell>Loading…</Shell>;
  if (data.unavailable || !data.payment)
    return <Shell>Receipts are being switched on — check back soon.</Shell>;

  const p = data.payment;
  const plan = p.metadata?.planId ? getBoostPlan(p.metadata.planId) : undefined;
  return (
    <Shell>
      <div className="mb-6 flex items-center justify-between gap-2 print:hidden">
        <Link to={"/dashboard/boost" as never} className="text-[13px] text-ink/60 hover:text-ink">
          ← Back to boosts
        </Link>
        <button onClick={() => window.print()} className={secondaryBtn}>
          <Printer className="h-4 w-4" /> Print / save PDF
        </button>
      </div>

      <article className="rounded-2xl border border-border/70 bg-card p-6 sm:p-8 print:border-0 print:p-0">
        <header className="flex flex-col gap-4 border-b border-border/70 pb-5 sm:flex-row sm:justify-between">
          <div>
            <p className="text-lg font-semibold text-ink">{BILLING.legalName}</p>
            <p className="text-[13px] text-ink/60">{BILLING.address}</p>
            {BILLING.gstin && (
              <p className="text-[13px] text-ink/60">
                GSTIN {BILLING.gstin} · Place of supply {BILLING.placeOfSupply}
              </p>
            )}
            <p className="text-[13px] text-ink/60">{BILLING.supportEmail}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink/50">Payment receipt</p>
            <p className="mt-1 text-[13px] text-ink">No. {p.razorpay_order_id}</p>
            <p className="text-[13px] text-ink/60">{fmtDateTime(p.paid_at ?? p.created_at)}</p>
          </div>
        </header>

        <section className="grid gap-4 py-5 text-[13px] sm:grid-cols-2">
          <div>
            <p className="text-ink/50">Billed to</p>
            <p className="text-ink">{data.payerEmail ?? "Nestly account holder"}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-ink/50">Status</p>
            <p className="font-medium capitalize text-ink">{p.status}</p>
          </div>
        </section>

        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-y border-border/70 text-left text-ink/50">
              <th className="py-2 font-medium">Description</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border/70 align-top">
              <td className="py-3 pr-4 text-ink">
                {plan?.label ?? `${p.metadata?.days ?? ""}-day boost`}: featured listing placement
                <br />
                <span className="text-ink/55">{p.metadata?.listingTitle}</span>
                {data.boost && (
                  <>
                    <br />
                    <span className="text-ink/55">
                      {fmtDate(data.boost.starts_at)} – {fmtDate(data.boost.ends_at)}
                    </span>
                  </>
                )}
                {BILLING.gstin && <span className="block text-ink/45">SAC {BILLING.sac}</span>}
              </td>
              <td className="py-3 text-right text-ink">{formatPaise(p.amount_paise)}</td>
            </tr>
            <tr>
              <td className="py-3 text-right font-semibold text-ink">Total paid</td>
              <td className="py-3 text-right font-semibold text-ink">
                {formatPaise(p.amount_paise)}
              </td>
            </tr>
          </tbody>
        </table>

        <dl className="mt-4 grid gap-1 text-[12px] text-ink/60">
          <div>
            <dt className="inline">Razorpay order ID: </dt>
            <dd className="inline font-mono">{p.razorpay_order_id}</dd>
          </div>
          <div>
            <dt className="inline">Razorpay payment ID: </dt>
            <dd className="inline font-mono">{p.razorpay_payment_id ?? "—"}</dd>
          </div>
        </dl>

        <p className="mt-6 border-t border-border/70 pt-4 text-[11.5px] leading-relaxed text-ink/50">
          {PRICES_INCLUDE_GST ? "Amount is inclusive of applicable taxes. " : ""}
          This is a payment acknowledgement, not a GST tax invoice.
          {BILLING.gstin
            ? ` For a tax invoice, write to ${BILLING.supportEmail} with the order ID above.`
            : ""}{" "}
          Computer-generated; no signature required.
        </p>
      </article>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background px-4 py-8 text-ink sm:py-12 print:bg-white print:py-0">
      <div className="mx-auto max-w-2xl text-sm text-ink/60">{children}</div>
    </div>
  );
}
