import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, Loader2, Mail, Printer, Smartphone, X } from "lucide-react";
import { z } from "zod";
import {
  claimTenancy,
  confirmRentPayment,
  getTenancy,
  recordRentPayment,
  sendTenancyInvite,
  updateTenancy,
  type RentMethod,
  type RentPaymentRow,
  type TenancyRow,
  type TenancyRole,
} from "@/lib/rent.functions";
import { formatInr } from "@/lib/pricing";
import {
  addMonths,
  clipToTenancy,
  dueDateFor,
  fyLabel,
  periodLabel,
  periodOfDate,
  periodRange,
  receiptPeriods,
  tenancyFinancialYears,
  panLikelyNeeded,
  type ReceiptKind,
} from "@/lib/rent-math";
import { buildUpiLink, isValidVpa, rentNote } from "@/lib/upi";
import { pageHead } from "@/lib/site";
import {
  ComingSoon,
  Field,
  PageHeader,
  StatusPill,
  fmtDate,
  inputCls,
  primaryBtn,
  secondaryBtn,
} from "@/components/money/MoneyUI";

export const Route = createFileRoute("/_authenticated/dashboard/rent/$tenancyId")({
  validateSearch: z.object({ invite: z.string().max(128).optional() }),
  head: () =>
    pageHead({
      title: "Tenancy",
      description: "Rent payments and receipts for a tenancy on Nestly.",
      path: "/dashboard/rent",
    }),
  component: TenancyPage,
});

type Loaded = Awaited<ReturnType<typeof getTenancy>>;

const METHOD_LABEL: Record<RentMethod, string> = {
  upi: "UPI",
  bank: "Bank transfer",
  cash: "Cash",
  other: "Other",
};

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function TenancyPage() {
  const { tenancyId } = Route.useParams();
  const { invite } = Route.useSearch();
  const fetchTenancy = useServerFn(getTenancy);
  const claim = useServerFn(claimTenancy);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  async function load() {
    try {
      setData(await fetchTenancy({ data: { tenancyId } }));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load this tenancy.");
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenancyId]);

  async function accept() {
    if (!invite) return;
    setClaiming(true);
    try {
      await claim({ data: { tenancyId, token: invite } });
      toast.success("Invite accepted.");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't accept the invite.");
    } finally {
      setClaiming(false);
    }
  }

  const back = (
    <Link to={"/dashboard/rent" as never} className="text-[13px] text-ink/60 hover:text-ink">
      ← All tenancies
    </Link>
  );

  if (error)
    return (
      <div className="space-y-4">
        {back}
        <p
          role="alert"
          className="rounded-2xl border border-coral/30 bg-coral/5 p-4 text-sm text-coral"
        >
          {error}
        </p>
      </div>
    );
  if (!data) return <p className="py-10 text-center text-sm text-ink/40">Loading…</p>;
  if (data.unavailable)
    return (
      <div className="space-y-4">
        {back}
        <ComingSoon title="Rent tracking is coming soon" />
      </div>
    );
  if (data.claimable)
    return (
      <div className="space-y-6">
        {back}
        <div className="rounded-2xl border border-border/70 bg-card p-6">
          <h1 className="text-xl font-medium text-ink">Rent tracking invite</h1>
          <p className="mt-2 text-sm text-ink/65">
            {data.landlordName} invited you to track rent for{" "}
            <strong className="text-ink">{data.propertyAddress}</strong>.
          </p>
          {invite ? (
            <button onClick={accept} disabled={claiming} className={`${primaryBtn} mt-5`}>
              {claiming && <Loader2 className="h-4 w-4 animate-spin" />} Accept invite
            </button>
          ) : (
            <p className="mt-4 text-sm text-ink/55">
              Open the invite link from your email to accept. It only works when you're signed in
              with the email address your landlord entered.
            </p>
          )}
        </div>
      </div>
    );

  return (
    <TenancyDetail
      role={data.role}
      tenancy={data.tenancy}
      payments={data.payments}
      onChange={load}
      back={back}
    />
  );
}

function TenancyDetail({
  role,
  tenancy: t,
  payments,
  onChange,
  back,
}: {
  role: TenancyRole;
  tenancy: TenancyRow;
  payments: RentPaymentRow[];
  onChange: () => Promise<void>;
  back: ReactNode;
}) {
  const pending = payments.filter((p) => !p.confirmed_by_owner);
  return (
    <div className="space-y-8">
      {back}
      <PageHeader
        eyebrow={role === "owner" ? "You're the landlord" : "You're the tenant"}
        title={t.property_address}
        intro={
          <>
            {formatInr(t.rent)}/month · due on day {t.due_day} · from {fmtDate(t.start_date)}
            {t.end_date ? ` to ${fmtDate(t.end_date)}` : ""} ·{" "}
            {role === "owner" ? `Tenant: ${t.tenant_name}` : `Landlord: ${t.landlord_name}`}
            {t.status === "ended" && " · Ended"}
          </>
        }
      />

      {role === "tenant" && t.status === "active" && (
        <PayRentCard tenancy={t} payments={payments} onChange={onChange} />
      )}
      {role === "owner" && (
        <>
          {!t.tenant_id && <InviteCard tenancy={t} onChange={onChange} />}
          {pending.length > 0 && <PendingCard pending={pending} onChange={onChange} />}
          <RecordPaymentCard tenancy={t} payments={payments} role="owner" onChange={onChange} />
        </>
      )}

      <Ledger payments={payments} />
      <ReceiptsCard tenancy={t} payments={payments} />
      {role === "owner" && <SettingsCard tenancy={t} onChange={onChange} />}
    </div>
  );
}

/** First month (from start up to next month) with no recorded payment. */
function suggestPeriod(t: TenancyRow, payments: RentPaymentRow[]): string {
  const start = periodOfDate(t.start_date);
  const nextMonth = addMonths(periodOfDate(new Date()), 1);
  const end =
    t.end_date && periodOfDate(t.end_date) < nextMonth ? periodOfDate(t.end_date) : nextMonth;
  const done = new Set(payments.map((p) => p.period));
  const open = periodRange(start, end).filter((p) => !done.has(p));
  return open[0] ?? end;
}

function periodOptions(t: TenancyRow): string[] {
  const start = periodOfDate(t.start_date);
  const nextMonth = addMonths(periodOfDate(new Date()), 1);
  const end =
    t.end_date && periodOfDate(t.end_date) < nextMonth ? periodOfDate(t.end_date) : nextMonth;
  return periodRange(start, end).reverse();
}

function PayRentCard({
  tenancy: t,
  payments,
  onChange,
}: {
  tenancy: TenancyRow;
  payments: RentPaymentRow[];
  onChange: () => Promise<void>;
}) {
  const [period, setPeriod] = useState(() => suggestPeriod(t, payments));
  const existing = payments.find((p) => p.period === period);
  const link = useMemo(() => {
    if (!t.owner_upi_id || !isValidVpa(t.owner_upi_id)) return null;
    try {
      return buildUpiLink({
        vpa: t.owner_upi_id,
        name: t.landlord_name,
        amount: t.rent,
        note: rentNote(period),
      });
    } catch {
      return null;
    }
  }, [t, period]);

  return (
    <section className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-[15px] font-semibold text-ink">Pay rent</h2>
      <div className="mt-4 grid gap-6 md:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          <Field label="Month" htmlFor="pay-period">
            <select
              id="pay-period"
              className={inputCls}
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            >
              {periodOptions(t).map((p) => (
                <option key={p} value={p}>
                  {periodLabel(p)} (due {fmtDate(dueDateFor(p, t.due_day))})
                  {payments.some((x) => x.period === p) ? " · recorded" : ""}
                </option>
              ))}
            </select>
          </Field>
          {existing ? (
            <p className="rounded-xl bg-muted/60 p-3 text-[13px] text-ink/70">
              Recorded {formatInr(existing.amount)} on {fmtDate(existing.paid_on)} ·{" "}
              {existing.confirmed_by_owner
                ? "confirmed by your landlord"
                : "waiting for your landlord to confirm"}
            </p>
          ) : link ? (
            <>
              <p className="text-[13px] text-ink/65">
                Pay <strong className="text-ink">{formatInr(t.rent)}</strong> to{" "}
                <strong className="text-ink">{t.landlord_name}</strong> ({t.owner_upi_id}). The
                money goes straight to your landlord; Nestly never holds it.
              </p>
              <a href={link} className={`${primaryBtn} md:hidden`}>
                <Smartphone className="h-4 w-4" /> Open UPI app
              </a>
            </>
          ) : (
            <p className="text-[13px] text-ink/65">
              Your landlord hasn't added a UPI ID. Pay them the way you've agreed, then record it
              below.
            </p>
          )}
        </div>
        {link && !existing && (
          <figure className="flex flex-col items-center gap-2 rounded-2xl border border-border/70 bg-white p-4">
            <QRCodeSVG value={link} size={168} level="M" aria-label="UPI payment QR code" />
            <figcaption className="text-center text-[11.5px] text-ink/55">
              Scan with any UPI app
            </figcaption>
          </figure>
        )}
      </div>
      {!existing?.confirmed_by_owner && (
        <div className="mt-6 border-t border-border/70 pt-5">
          <RecordPaymentForm
            tenancy={t}
            role="tenant"
            period={period}
            onPeriodChange={setPeriod}
            onDone={onChange}
            submitLabel="I've paid, notify my landlord"
          />
        </div>
      )}
    </section>
  );
}

function RecordPaymentCard(props: {
  tenancy: TenancyRow;
  payments: RentPaymentRow[];
  role: TenancyRole;
  onChange: () => Promise<void>;
}) {
  const [period, setPeriod] = useState(() => suggestPeriod(props.tenancy, props.payments));
  return (
    <section className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-[15px] font-semibold text-ink">Record a payment you received</h2>
      <p className="mt-1 text-[12.5px] text-ink/55">
        Payments you record are confirmed automatically.
      </p>
      <div className="mt-4">
        <RecordPaymentForm
          tenancy={props.tenancy}
          role="owner"
          period={period}
          onPeriodChange={setPeriod}
          onDone={props.onChange}
          submitLabel="Record payment"
          showPeriod
        />
      </div>
    </section>
  );
}

function RecordPaymentForm({
  tenancy: t,
  role,
  period,
  onPeriodChange,
  onDone,
  submitLabel,
  showPeriod,
}: {
  tenancy: TenancyRow;
  role: TenancyRole;
  period: string;
  onPeriodChange: (p: string) => void;
  onDone: () => Promise<void>;
  submitLabel: string;
  showPeriod?: boolean;
}) {
  const record = useServerFn(recordRentPayment);
  const [amount, setAmount] = useState(String(t.rent));
  const [paidOn, setPaidOn] = useState(todayIso());
  const [method, setMethod] = useState<RentMethod>("upi");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await record({
        data: {
          tenancyId: t.id,
          period,
          amount: Math.round(Number(amount)),
          paidOn,
          method,
          reference: reference.trim() || null,
        },
      });
      toast.success(
        role === "owner"
          ? "Payment recorded."
          : "Recorded. Your landlord will be asked to confirm.",
      );
      setReference("");
      await onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't record the payment.");
    } finally {
      setBusy(false);
    }
  }

  const id = `rp-${role}`;
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" aria-label="Record rent payment">
      {showPeriod && (
        <Field label="Month" htmlFor={`${id}-period`}>
          <select
            id={`${id}-period`}
            className={inputCls}
            value={period}
            onChange={(e) => onPeriodChange(e.target.value)}
          >
            {periodOptions(t).map((p) => (
              <option key={p} value={p}>
                {periodLabel(p)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Amount (₹)" htmlFor={`${id}-amt`}>
        <input
          id={`${id}-amt`}
          type="number"
          min={1}
          required
          inputMode="numeric"
          className={inputCls}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Field label="Paid on" htmlFor={`${id}-date`}>
        <input
          id={`${id}-date`}
          type="date"
          required
          max={todayIso()}
          className={inputCls}
          value={paidOn}
          onChange={(e) => setPaidOn(e.target.value)}
        />
      </Field>
      <Field label="Method" htmlFor={`${id}-method`}>
        <select
          id={`${id}-method`}
          className={inputCls}
          value={method}
          onChange={(e) => setMethod(e.target.value as RentMethod)}
        >
          {(Object.keys(METHOD_LABEL) as RentMethod[]).map((m) => (
            <option key={m} value={m}>
              {METHOD_LABEL[m]}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label={method === "upi" ? "UPI reference / UTR" : "Reference (optional)"}
        htmlFor={`${id}-ref`}
        hint={method === "upi" ? "12-digit number shown in your UPI app after paying." : undefined}
      >
        <input
          id={`${id}-ref`}
          maxLength={100}
          required={method === "upi" && role === "tenant"}
          className={inputCls}
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
      </Field>
      <div className="sm:col-span-2">
        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {submitLabel}
        </button>
      </div>
    </form>
  );
}

function InviteCard({
  tenancy: t,
  onChange,
}: {
  tenancy: TenancyRow;
  onChange: () => Promise<void>;
}) {
  const send = useServerFn(sendTenancyInvite);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    try {
      const res = await send({ data: { tenancyId: t.id } });
      setUrl(res.url);
      toast.success(
        res.sent
          ? `Invite emailed to ${t.tenant_email}.`
          : "Invite link ready. Share it with your tenant.",
      );
      await onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the invite.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
      <h2 className="text-[15px] font-semibold text-ink">Tenant hasn't joined yet</h2>
      <p className="mt-1 text-[13px] text-ink/65">
        {t.invite_sent_at
          ? `Last invite sent ${fmtDate(t.invite_sent_at)} to ${t.tenant_email}.`
          : `Invite ${t.tenant_email} so they can pay by UPI and download receipts.`}{" "}
        Sending a new invite makes older links stop working.
      </p>
      <button onClick={go} disabled={busy} className={`${secondaryBtn} mt-3`}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
        {t.invite_sent_at ? "Resend invite" : "Send invite"}
      </button>
      {url && (
        <div className="mt-3 flex items-center gap-2">
          <input
            readOnly
            value={url}
            aria-label="Invite link"
            className={`${inputCls} text-[12px]`}
          />
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => navigator.clipboard?.writeText(url).then(() => toast.success("Copied"))}
            aria-label="Copy invite link"
          >
            <Copy className="h-4 w-4" />
          </button>
        </div>
      )}
    </section>
  );
}

function PendingCard({
  pending,
  onChange,
}: {
  pending: RentPaymentRow[];
  onChange: () => Promise<void>;
}) {
  const confirm = useServerFn(confirmRentPayment);
  const [busyId, setBusyId] = useState<string | null>(null);
  async function act(p: RentPaymentRow, action: "confirm" | "reject") {
    if (
      action === "reject" &&
      !window.confirm("Remove this payment record? The tenant can record it again.")
    )
      return;
    setBusyId(p.id);
    try {
      await confirm({ data: { paymentId: p.id, action } });
      toast.success(action === "confirm" ? "Confirmed" : "Removed");
      await onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusyId(null);
    }
  }
  return (
    <section className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-[15px] font-semibold text-ink">Waiting for your confirmation</h2>
      <p className="mt-1 text-[12.5px] text-ink/55">
        Check your bank or UPI app for each reference before confirming.
      </p>
      <ul className="mt-3 divide-y divide-border/70">
        {pending.map((p) => (
          <li
            key={p.id}
            className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]"
          >
            <span>
              <strong className="text-ink">{periodLabel(p.period)}</strong> · {formatInr(p.amount)}{" "}
              · {METHOD_LABEL[p.method]}
              {p.reference ? ` · ref ${p.reference}` : ""} · paid {fmtDate(p.paid_on)}
            </span>
            <span className="flex gap-2">
              <button
                onClick={() => act(p, "confirm")}
                disabled={busyId === p.id}
                className={primaryBtn}
              >
                <Check className="h-4 w-4" /> Confirm
              </button>
              <button
                onClick={() => act(p, "reject")}
                disabled={busyId === p.id}
                className={secondaryBtn}
              >
                <X className="h-4 w-4" /> Not received
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Ledger({ payments }: { payments: RentPaymentRow[] }) {
  return (
    <section>
      <h2 className="text-[15px] font-semibold text-ink">Payment history</h2>
      {payments.length === 0 ? (
        <p className="mt-2 text-sm text-ink/50">No payments recorded yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-2xl border border-border/70 bg-card">
          <table className="w-full min-w-[520px] text-[13px]">
            <thead>
              <tr className="border-b border-border/70 text-left text-ink/50">
                <th className="px-4 py-2 font-medium">Month</th>
                <th className="px-4 py-2 font-medium">Amount</th>
                <th className="px-4 py-2 font-medium">Paid on</th>
                <th className="px-4 py-2 font-medium">Method</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id} className="border-b border-border/50 last:border-0">
                  <td className="px-4 py-2.5 text-ink">{periodLabel(p.period)}</td>
                  <td className="px-4 py-2.5">{formatInr(p.amount)}</td>
                  <td className="px-4 py-2.5">{fmtDate(p.paid_on)}</td>
                  <td className="px-4 py-2.5">
                    {METHOD_LABEL[p.method]}
                    {p.reference && (
                      <span className="block text-[11.5px] text-ink/45">{p.reference}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {p.confirmed_by_owner ? (
                      <StatusPill tone="ok">Confirmed</StatusPill>
                    ) : (
                      <StatusPill tone="warn">Awaiting landlord</StatusPill>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ReceiptsCard({
  tenancy: t,
  payments,
}: {
  tenancy: TenancyRow;
  payments: RentPaymentRow[];
}) {
  const years = tenancyFinancialYears(t.start_date, t.end_date);
  const [fy, setFy] = useState(years[years.length - 1] ?? new Date().getFullYear());
  const [kind, setKind] = useState<ReceiptKind>("monthly");
  const confirmed = new Set(payments.filter((p) => p.confirmed_by_owner).map((p) => p.period));
  const buckets = receiptPeriods(kind, fy)
    .map((b) => ({ ...b, months: clipToTenancy(b.months, t.start_date, t.end_date) }))
    .filter((b) => b.months.length > 0);

  return (
    <section className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-[15px] font-semibold text-ink">Rent receipts (for HRA)</h2>
      <p className="mt-1 text-[12.5px] text-ink/55">
        Receipts include only payments your landlord has confirmed.
        {panLikelyNeeded(t.rent) && !t.owner_pan
          ? " Annual rent is above ₹1,00,000, so employers usually ask for the landlord's PAN, which hasn't been added."
          : ""}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <select
          aria-label="Financial year"
          className={`${inputCls} w-auto`}
          value={fy}
          onChange={(e) => setFy(Number(e.target.value))}
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {fyLabel(y)}
            </option>
          ))}
        </select>
        <div
          className="flex rounded-full border border-border/70 p-1 text-[12px]"
          role="tablist"
          aria-label="Receipt type"
        >
          {(["monthly", "quarterly", "annual"] as const).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={kind === k}
              onClick={() => setKind(k)}
              className={`rounded-full px-3 py-1 capitalize ${kind === k ? "bg-ink text-cream" : "text-ink/70"}`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <ul className="mt-4 divide-y divide-border/70">
        {buckets.length === 0 && (
          <li className="py-3 text-sm text-ink/50">No months in this year.</li>
        )}
        {buckets.map((b) => {
          const n = b.months.filter((m) => confirmed.has(m)).length;
          return (
            <li
              key={b.key}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]"
            >
              <span className="text-ink">
                {b.label}
                <span className="ml-2 text-ink/45">
                  {n}/{b.months.length} month{b.months.length === 1 ? "" : "s"} confirmed
                </span>
              </span>
              {n > 0 ? (
                <Link
                  to={"/receipt/rent/$tenancyId" as never}
                  params={{ tenancyId: t.id } as never}
                  search={{ kind, fy, key: b.key } as never}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-ink underline-offset-2 hover:underline"
                >
                  <Printer className="h-3.5 w-3.5" /> Receipt
                </Link>
              ) : (
                <span className="text-[12px] text-ink/40">Nothing confirmed</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SettingsCard({
  tenancy: t,
  onChange,
}: {
  tenancy: TenancyRow;
  onChange: () => Promise<void>;
}) {
  const update = useServerFn(updateTenancy);
  const [upi, setUpi] = useState(t.owner_upi_id ?? "");
  const [pan, setPan] = useState(t.owner_pan ?? "");
  const [rent, setRent] = useState(String(t.rent));
  const [endDate, setEndDate] = useState(t.end_date ?? "");
  const [email, setEmail] = useState(t.tenant_email);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (upi.trim() && !isValidVpa(upi)) return toast.error("Check the UPI ID (name@bank).");
    setBusy(true);
    try {
      await update({
        data: {
          tenancyId: t.id,
          ownerUpiId: upi.trim() || null,
          ownerPan: pan.trim().toUpperCase() || null,
          rent: Math.round(Number(rent)),
          endDate: endDate || null,
          ...(t.tenant_id ? {} : { tenantEmail: email.trim() }),
        },
      });
      toast.success("Saved");
      await onChange();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "active" | "ended") {
    if (
      status === "ended" &&
      !window.confirm("End this tenancy? Reminders will stop. Receipts stay available.")
    )
      return;
    try {
      await update({ data: { tenancyId: t.id, status } });
      toast.success(status === "ended" ? "Tenancy ended" : "Tenancy reactivated");
      await onChange();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  return (
    <section className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
      <h2 className="text-[15px] font-semibold text-ink">Tenancy details</h2>
      <form onSubmit={save} className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Your UPI ID" htmlFor="s-upi">
          <input
            id="s-upi"
            className={inputCls}
            value={upi}
            onChange={(e) => setUpi(e.target.value)}
          />
        </Field>
        <Field
          label="Your PAN (optional)"
          htmlFor="s-pan"
          hint="Printed on receipts. Usually only needed when annual rent is above ₹1,00,000."
        >
          <input
            id="s-pan"
            maxLength={10}
            className={`${inputCls} uppercase`}
            value={pan}
            onChange={(e) => setPan(e.target.value)}
          />
        </Field>
        <Field label="Monthly rent (₹)" htmlFor="s-rent">
          <input
            id="s-rent"
            type="number"
            min={1}
            className={inputCls}
            value={rent}
            onChange={(e) => setRent(e.target.value)}
          />
        </Field>
        <Field label="End date" htmlFor="s-end">
          <input
            id="s-end"
            type="date"
            min={t.start_date}
            className={inputCls}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </Field>
        {!t.tenant_id && (
          <Field
            label="Tenant's email"
            htmlFor="s-email"
            hint="Changing it cancels the current invite."
          >
            <input
              id="s-email"
              type="email"
              className={inputCls}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="submit" disabled={busy} className={primaryBtn}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </button>
          {t.status === "active" ? (
            <button type="button" onClick={() => setStatus("ended")} className={secondaryBtn}>
              End tenancy
            </button>
          ) : (
            <button type="button" onClick={() => setStatus("active")} className={secondaryBtn}>
              Reactivate
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
