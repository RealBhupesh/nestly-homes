import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CreditCard, Loader2 } from "lucide-react";
import {
  endBoostAdmin,
  getAdminPaymentsOverview,
  grantAdminBoost,
  type AdminPaymentsOverview,
} from "@/lib/payments-admin.functions";
import { formatPaise } from "@/lib/pricing";
import { fmtDate, fmtDateTime } from "@/components/money/MoneyUI";

export const Route = createFileRoute("/_authenticated/admin/payments")({
  component: AdminPayments,
});

type Filter = "all" | "created" | "paid" | "failed" | "refunded";

const STATUS_STYLE: Record<string, string> = {
  paid: "bg-teal/15 text-teal",
  created: "bg-muted text-ink/60",
  failed: "bg-coral/15 text-coral",
  refunded: "bg-amber-100 text-amber-800",
};

function AdminPayments() {
  const load = useServerFn(getAdminPaymentsOverview);
  const grant = useServerFn(grantAdminBoost);
  const end = useServerFn(endBoostAdmin);
  const [filter, setFilter] = useState<Filter>("all");
  const [data, setData] = useState<AdminPaymentsOverview | null>(null);
  const [listingId, setListingId] = useState("");
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setData(null);
    try {
      setData(await load({ data: { status: filter } }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load payments");
    }
  }
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function onGrant(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await grant({ data: { listingId: listingId.trim(), days: Number(days) } });
      toast.success(`Featured until ${fmtDate(r.endsAt)}`);
      setListingId("");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function onEnd(boostId: string, hasPayment: boolean) {
    const refunded =
      hasPayment &&
      window.confirm(
        "Also mark the linked payment as refunded? (Issue the refund in the Razorpay dashboard first.)",
      );
    if (!window.confirm("End this boost now?")) return;
    try {
      await end({ data: { boostId, markRefunded: refunded } });
      toast.success("Boost ended");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-ink/45">Revenue</p>
          <h1 className="mt-1 text-2xl font-medium tracking-tight text-ink sm:text-3xl">
            Payments & boosts
          </h1>
          <p className="mt-1 text-[13px] text-ink/55">
            Razorpay orders for listing boosts. Refunds are issued in the Razorpay dashboard.
          </p>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto rounded-full border border-border/70 bg-background p-1 text-[12px]">
          {(["all", "paid", "created", "failed", "refunded"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`shrink-0 rounded-full px-3 py-1 capitalize ${filter === f ? "bg-ink text-cream" : "text-ink/70 hover:text-ink"}`}
            >
              {f}
            </button>
          ))}
        </div>
      </header>

      {data === null && <p className="text-sm text-ink/50">Loading…</p>}
      {data?.unavailable && (
        <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-ink/60">
          The <code>payments</code> / <code>featured_boosts</code> tables aren't in this database
          yet. Apply the latest migrations.
        </p>
      )}

      {data && !data.unavailable && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Collected", formatPaise(data.totals.paidPaise)],
              ["Paid orders", String(data.totals.paidCount)],
              ["Abandoned", String(data.totals.createdCount)],
              ["Failed", String(data.totals.failedCount)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-border/70 bg-card p-4">
                <p className="text-[11px] uppercase tracking-wide text-ink/45">{k}</p>
                <p className="mt-1 text-xl font-medium text-ink">{v}</p>
              </div>
            ))}
          </div>

          <section className="rounded-2xl border border-border/70 bg-card p-4">
            <h2 className="text-[14px] font-semibold text-ink">Feature a listing (admin boost)</h2>
            <form onSubmit={onGrant} className="mt-3 flex flex-wrap items-end gap-2">
              <label className="min-w-[260px] flex-1 text-[12px] text-ink/60">
                Listing ID
                <input
                  required
                  value={listingId}
                  onChange={(e) => setListingId(e.target.value)}
                  pattern="[0-9a-fA-F-]{36}"
                  placeholder="uuid"
                  className="mt-1 block w-full rounded-full border border-border/70 bg-background px-3 py-1.5 text-[13px] text-ink"
                />
              </label>
              <label className="text-[12px] text-ink/60">
                Days
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                  className="mt-1 block w-24 rounded-full border border-border/70 bg-background px-3 py-1.5 text-[13px] text-ink"
                />
              </label>
              <button
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[12px] font-medium text-cream disabled:opacity-50"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Grant
              </button>
            </form>
            <p className="mt-2 text-[11.5px] text-ink/45">
              Admin boosts expire like paid ones. Listings featured by hand with no boost history
              are never auto-unfeatured.
            </p>
          </section>

          <section>
            <h2 className="text-[14px] font-semibold text-ink">Active & upcoming boosts</h2>
            {data.activeBoosts.length === 0 ? (
              <p className="mt-2 text-sm text-ink/50">None.</p>
            ) : (
              <ul className="mt-2 divide-y divide-border/70 rounded-2xl border border-border/70 bg-card">
                {data.activeBoosts.map((b) => (
                  <li
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[13px]"
                  >
                    <span className="min-w-0">
                      <Link
                        to="/listing/$id"
                        params={{ id: b.listing_id }}
                        className="text-ink hover:underline"
                      >
                        {b.listing_title ?? b.listing_id}
                      </Link>
                      <span className="ml-2 text-ink/45">
                        {fmtDate(b.starts_at)} → {fmtDate(b.ends_at)} · {b.source}
                      </span>
                    </span>
                    <button
                      onClick={() => onEnd(b.id, Boolean(b.payment_id))}
                      className="rounded-full border border-border/70 px-3 py-1 text-[12px] text-ink/70 hover:text-ink"
                    >
                      End now
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="text-[14px] font-semibold text-ink">Payments</h2>
            {data.payments.length === 0 ? (
              <div className="mt-2 rounded-2xl border border-dashed border-border/70 p-8 text-center text-sm text-ink/50">
                <CreditCard className="mx-auto mb-2 h-5 w-5 text-ink/30" />
                No payments.
              </div>
            ) : (
              <div className="mt-2 overflow-x-auto rounded-2xl border border-border/70 bg-card">
                <table className="w-full min-w-[720px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-border/70 text-left text-ink/50">
                      <th className="px-3 py-2 font-medium">When</th>
                      <th className="px-3 py-2 font-medium">User</th>
                      <th className="px-3 py-2 font-medium">What</th>
                      <th className="px-3 py-2 font-medium">Amount</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Razorpay IDs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.payments.map((p) => (
                      <tr key={p.id} className="border-b border-border/50 last:border-0">
                        <td className="px-3 py-2">{fmtDateTime(p.created_at)}</td>
                        <td className="px-3 py-2">{p.user_name ?? p.user_id.slice(0, 8)}</td>
                        <td className="px-3 py-2">
                          {p.purpose} · {p.metadata?.listingTitle ?? "—"}
                          {p.metadata?.days ? ` · ${p.metadata.days}d` : ""}
                        </td>
                        <td className="px-3 py-2">{formatPaise(p.amount_paise)}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${STATUS_STYLE[p.status] ?? ""}`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-ink/60">
                          {p.razorpay_order_id}
                          {p.razorpay_payment_id && (
                            <span className="block">{p.razorpay_payment_id}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
