import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type ReactNode } from "react";
import { Printer } from "lucide-react";
import { z } from "zod";
import { getTenancy, type RentPaymentRow, type TenancyRow } from "@/lib/rent.functions";
import { formatInr } from "@/lib/pricing";
import {
  clipToTenancy,
  needsRevenueStamp,
  panLikelyNeeded,
  periodLabel,
  receiptPeriods,
  REVENUE_STAMP_CASH_THRESHOLD,
} from "@/lib/rent-math";
import { pageHead } from "@/lib/site";
import { fmtDate, secondaryBtn } from "@/components/money/MoneyUI";

export const Route = createFileRoute("/_authenticated/receipt/rent/$tenancyId")({
  validateSearch: z.object({
    kind: z.enum(["monthly", "quarterly", "annual"]).default("monthly"),
    fy: z.coerce.number().int().min(2000).max(2100),
    key: z.string().max(20),
  }),
  head: () =>
    pageHead({
      title: "Rent receipt",
      description: "Rent receipt generated on Nestly.",
      path: "/dashboard/rent",
    }),
  component: RentReceipt,
});

type Loaded = Awaited<ReturnType<typeof getTenancy>>;

const METHOD: Record<string, string> = {
  upi: "UPI",
  bank: "Bank transfer",
  cash: "Cash",
  other: "Other",
};

function RentReceipt() {
  const { tenancyId } = Route.useParams();
  const { kind, fy, key } = Route.useSearch();
  const fetchTenancy = useServerFn(getTenancy);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchTenancy({ data: { tenancyId } })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load the receipt."));
  }, [tenancyId, fetchTenancy]);

  if (error)
    return (
      <Shell>
        <p role="alert" className="text-coral">
          {error}
        </p>
      </Shell>
    );
  if (!data) return <Shell>Loading…</Shell>;
  if (data.unavailable) return <Shell>Receipts are being switched on — check back soon.</Shell>;
  if (data.claimable) return <Shell>You don't have access to this tenancy.</Shell>;

  const bucket = receiptPeriods(kind, fy).find((b) => b.key === key);
  if (!bucket) return <Shell>That receipt period doesn't exist.</Shell>;
  return (
    <ReceiptBody
      tenancy={data.tenancy}
      payments={data.payments}
      label={bucket.label}
      months={bucket.months}
    />
  );
}

function ReceiptBody({
  tenancy: t,
  payments,
  label,
  months: allMonths,
}: {
  tenancy: TenancyRow;
  payments: RentPaymentRow[];
  label: string;
  months: string[];
}) {
  const months = clipToTenancy(allMonths, t.start_date, t.end_date);
  const rows = payments
    .filter((p) => p.confirmed_by_owner && months.includes(p.period))
    .sort((a, b) => (a.period < b.period ? -1 : 1));
  const missing = months.filter((m) => !rows.some((r) => r.period === m));
  const total = rows.reduce((n, r) => n + r.amount, 0);
  const anyStamp = rows.some((r) => needsRevenueStamp(r.amount, r.method));
  const receiptNo = `NR-${t.id.slice(0, 8).toUpperCase()}-${months[0] ?? ""}${months.length > 1 ? `-${months[months.length - 1]}` : ""}`;

  return (
    <Shell>
      <div className="mb-6 flex items-center justify-between gap-2 print:hidden">
        <Link
          to={"/dashboard/rent/$tenancyId" as never}
          params={{ tenancyId: t.id } as never}
          className="text-[13px] text-ink/60 hover:text-ink"
        >
          ← Back to tenancy
        </Link>
        <button onClick={() => window.print()} className={secondaryBtn}>
          <Printer className="h-4 w-4" /> Print / save PDF
        </button>
      </div>

      <article className="rounded-2xl border border-border/70 bg-card p-6 text-[13.5px] leading-relaxed text-ink sm:p-8 print:border-0 print:p-0">
        <header className="flex flex-col gap-2 border-b border-border/70 pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink/50">Rent receipt</p>
            <h1 className="text-xl font-semibold">{label}</h1>
          </div>
          <p className="text-[12px] text-ink/55">Receipt no. {receiptNo}</p>
        </header>

        <p className="mt-5">
          Received with thanks from <strong>{t.tenant_name}</strong> a sum of{" "}
          <strong>{formatInr(total)}</strong> towards rent for the property at{" "}
          <strong>{t.property_address}</strong> for the period {label}, as detailed below.
        </p>

        <table className="mt-5 w-full text-[13px]">
          <thead>
            <tr className="border-y border-border/70 text-left text-ink/50">
              <th className="py-2 font-medium">Month</th>
              <th className="py-2 font-medium">Paid on</th>
              <th className="py-2 font-medium">Mode / reference</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/50">
                <td className="py-2">{periodLabel(r.period)}</td>
                <td className="py-2">{fmtDate(r.paid_on)}</td>
                <td className="py-2">
                  {METHOD[r.method] ?? r.method}
                  {r.reference ? ` · ${r.reference}` : ""}
                </td>
                <td className="py-2 text-right">{formatInr(r.amount)}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={3} className="py-2 text-right font-semibold">
                Total
              </td>
              <td className="py-2 text-right font-semibold">{formatInr(total)}</td>
            </tr>
          </tbody>
        </table>

        {missing.length > 0 && (
          <p className="mt-3 text-[12px] text-ink/55">
            Not included (no landlord-confirmed payment recorded):{" "}
            {missing.map(periodLabel).join(", ")}.
          </p>
        )}

        <section className="mt-8 grid gap-6 sm:grid-cols-2">
          <div>
            <p className="text-ink/50">Landlord</p>
            <p className="font-medium">{t.landlord_name}</p>
            <p>
              PAN:{" "}
              {t.owner_pan ??
                (panLikelyNeeded(t.rent) ? "not provided" : "not required / not provided")}
            </p>
          </div>
          <div className="sm:text-right">
            <div className="ml-auto mt-8 h-px w-48 bg-ink/40 sm:ml-auto" />
            <p className="mt-1 text-[12px] text-ink/55">Landlord's signature</p>
            {anyStamp && (
              <div className="mt-3 inline-block rounded border border-dashed border-ink/40 px-3 py-4 text-[11px] text-ink/55">
                Affix revenue stamp
              </div>
            )}
          </div>
        </section>

        <footer className="mt-8 space-y-1.5 border-t border-border/70 pt-4 text-[11.5px] leading-relaxed text-ink/50">
          <p>
            Generated on Nestly from payments recorded by the tenant/landlord and confirmed by the
            landlord. Nestly does not handle rent money and has not independently verified these
            payments. This receipt is valid only when signed by the landlord.
          </p>
          {anyStamp && (
            <p>
              A cash payment above ₹{REVENUE_STAMP_CASH_THRESHOLD.toLocaleString("en-IN")} is
              included; a revenue stamp is conventionally affixed and signed across.
            </p>
          )}
          {panLikelyNeeded(t.rent) && !t.owner_pan && (
            <p>
              Annual rent exceeds ₹1,00,000; employers usually require the landlord's PAN for HRA
              claims.
            </p>
          )}
          <p>
            This is not tax advice. Check your employer's HRA requirements or ask a tax adviser.
          </p>
        </footer>
      </article>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background px-4 py-8 text-ink sm:py-12 print:bg-white print:py-0">
      <div className="mx-auto max-w-2xl text-sm text-ink/70">{children}</div>
    </div>
  );
}
