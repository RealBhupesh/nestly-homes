import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ArrowUpRight, IndianRupee, Loader2, Plus, X } from "lucide-react";
import { z } from "zod";
import {
  createTenancy,
  getTenancyPrefill,
  listMyListingsForTenancy,
  listMyTenancies,
  type TenancyListItem,
} from "@/lib/rent.functions";
import { formatInr } from "@/lib/pricing";
import { panLikelyNeeded, periodLabel } from "@/lib/rent-math";
import { isValidVpa } from "@/lib/upi";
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

export const Route = createFileRoute("/_authenticated/dashboard/rent/")({
  validateSearch: z.object({ conversationId: z.string().uuid().optional() }),
  head: () =>
    pageHead({
      title: "Rent",
      description: "Track rent, pay by UPI and download HRA rent receipts on Nestly.",
      path: "/dashboard/rent",
    }),
  component: RentPage,
});

function RentPage() {
  const search = Route.useSearch();
  const list = useServerFn(listMyTenancies);
  const [items, setItems] = useState<TenancyListItem[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(Boolean(search.conversationId));

  async function load() {
    try {
      const res = await list();
      setUnavailable(res.unavailable);
      setItems(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load tenancies.");
      setItems([]);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const asOwner = (items ?? []).filter((t) => t.role === "owner");
  const asTenant = (items ?? []).filter((t) => t.role === "tenant");

  return (
    <div className="space-y-8 sm:space-y-10">
      <PageHeader
        eyebrow="Money"
        title="Rent"
        intro="Tenants pay landlords directly by UPI; Nestly never holds your money. Record each payment, have the landlord confirm it, and download rent receipts for HRA."
        actions={
          !unavailable && !showForm ? (
            <button onClick={() => setShowForm(true)} className={primaryBtn}>
              <Plus className="h-4 w-4" /> Add a tenancy
            </button>
          ) : null
        }
      />

      {error && (
        <p role="alert" className="text-sm text-coral">
          {error}
        </p>
      )}
      {items === null && <p className="py-10 text-center text-sm text-ink/40">Loading…</p>}
      {unavailable && <ComingSoon title="Rent tracking is coming soon" />}

      {!unavailable && showForm && (
        <NewTenancyForm
          conversationId={search.conversationId}
          onCancel={() => setShowForm(false)}
        />
      )}

      {!unavailable && items && items.length === 0 && !showForm && (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
          <div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-muted text-ink/60">
            <IndianRupee className="h-4 w-4" />
          </div>
          <p className="mt-4 text-base text-ink">No tenancies yet.</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink/55">
            Landlords: add a tenancy and invite your tenant by email. Tenants: open the invite link
            your landlord sends you.
          </p>
        </div>
      )}

      {asOwner.length > 0 && <TenancyList title="As landlord" items={asOwner} />}
      {asTenant.length > 0 && <TenancyList title="As tenant" items={asTenant} />}
    </div>
  );
}

function TenancyList({ title, items }: { title: string; items: TenancyListItem[] }) {
  return (
    <section>
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      <ul className="mt-3 divide-y divide-border/70 rounded-2xl border border-border/70 bg-card">
        {items.map((t) => (
          <li key={t.id}>
            <Link
              to={"/dashboard/rent/$tenancyId" as never}
              params={{ tenancyId: t.id } as never}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-muted/40"
            >
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium text-ink">
                  {t.property_address}
                </span>
                <span className="block text-[12.5px] text-ink/55">
                  {t.role === "owner" ? `Tenant: ${t.tenant_name}` : `Landlord: ${t.landlord_name}`}{" "}
                  · {formatInr(t.rent)}/mo · due on day {t.due_day}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {t.status === "ended" && <StatusPill tone="muted">Ended</StatusPill>}
                {t.role === "owner" && !t.tenant_id && (
                  <StatusPill tone="warn">
                    {t.invite_sent_at ? "Invite sent" : "Not invited"}
                  </StatusPill>
                )}
                {t.pendingConfirmations > 0 && (
                  <StatusPill tone="warn">{t.pendingConfirmations} to confirm</StatusPill>
                )}
                {t.lastPeriodPaid && (
                  <StatusPill tone="ok">Paid to {periodLabel(t.lastPeriodPaid)}</StatusPill>
                )}
                <ArrowUpRight className="h-4 w-4 text-ink/40" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function NewTenancyForm({
  conversationId,
  onCancel,
}: {
  conversationId?: string;
  onCancel: () => void;
}) {
  const navigate = useNavigate();
  const prefill = useServerFn(getTenancyPrefill);
  const listListings = useServerFn(listMyListingsForTenancy);
  const create = useServerFn(createTenancy);
  const [listings, setListings] = useState<
    { id: string; title: string; address_line: string; city: string; price_amount: number }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    listingId: "",
    tenantName: "",
    tenantEmail: "",
    landlordName: "",
    propertyAddress: "",
    rent: "",
    dueDay: "5",
    startDate: todayIso(),
    endDate: "",
    ownerUpiId: "",
    ownerPan: "",
    sendInvite: true,
  });
  const set = (k: keyof typeof f, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    listListings()
      .then(setListings)
      .catch(() => {});
    if (conversationId) {
      prefill({ data: { conversationId } })
        .then((p) =>
          setF((cur) => ({
            ...cur,
            listingId: p.listingId ?? "",
            tenantName: p.tenantName || cur.tenantName,
            tenantEmail: p.tenantEmail || cur.tenantEmail,
            landlordName: p.landlordName || cur.landlordName,
            propertyAddress: p.propertyAddress || cur.propertyAddress,
            rent: p.rent ? String(p.rent) : cur.rent,
          })),
        )
        .catch((e) => toast.error(e instanceof Error ? e.message : "Couldn't prefill."));
    }
  }, [conversationId, listListings, prefill]);

  function pickListing(id: string) {
    const l = listings.find((x) => x.id === id);
    setF((cur) => ({
      ...cur,
      listingId: id,
      propertyAddress: l ? `${l.address_line}, ${l.city}` : cur.propertyAddress,
      rent: l && !cur.rent ? String(l.price_amount) : cur.rent,
    }));
  }

  const rentNum = Number(f.rent);
  const panHint = rentNum > 0 && panLikelyNeeded(rentNum);
  const upiInvalid = f.ownerUpiId.trim() !== "" && !isValidVpa(f.ownerUpiId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (upiInvalid) return toast.error("Check the UPI ID (it looks like name@bank).");
    setBusy(true);
    try {
      const res = await create({
        data: {
          listingId: f.listingId || null,
          conversationId: conversationId ?? null,
          tenantName: f.tenantName,
          tenantEmail: f.tenantEmail,
          landlordName: f.landlordName,
          propertyAddress: f.propertyAddress,
          rent: Math.round(rentNum),
          dueDay: Number(f.dueDay),
          startDate: f.startDate,
          endDate: f.endDate || null,
          ownerUpiId: f.ownerUpiId.trim() || null,
          ownerPan: f.ownerPan.trim().toUpperCase() || null,
          sendInvite: f.sendInvite,
        },
      });
      toast.success(
        f.sendInvite
          ? res.invited
            ? "Tenancy saved and invite emailed."
            : "Tenancy saved. The invite email wasn't sent; use “Resend invite” on the next page to get a link you can share."
          : "Tenancy saved.",
      );
      navigate({
        to: "/dashboard/rent/$tenancyId" as never,
        params: { tenancyId: res.id } as never,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-5 rounded-2xl border border-border/70 bg-card p-5 sm:p-6"
      aria-label="New tenancy"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold text-ink">New tenancy</h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-ink/50 hover:text-ink"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {listings.length > 0 && (
          <Field label="Listing (optional)" htmlFor="t-listing">
            <select
              id="t-listing"
              className={inputCls}
              value={f.listingId}
              onChange={(e) => pickListing(e.target.value)}
            >
              <option value="">Not linked to a listing</option>
              {listings.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Property address" htmlFor="t-addr">
          <input
            id="t-addr"
            required
            minLength={3}
            maxLength={400}
            className={inputCls}
            value={f.propertyAddress}
            onChange={(e) => set("propertyAddress", e.target.value)}
          />
        </Field>
        <Field label="Your name (as landlord)" htmlFor="t-ll">
          <input
            id="t-ll"
            required
            maxLength={120}
            className={inputCls}
            value={f.landlordName}
            onChange={(e) => set("landlordName", e.target.value)}
          />
        </Field>
        <Field label="Tenant's name" htmlFor="t-tn">
          <input
            id="t-tn"
            required
            maxLength={120}
            className={inputCls}
            value={f.tenantName}
            onChange={(e) => set("tenantName", e.target.value)}
          />
        </Field>
        <Field
          label="Tenant's email"
          htmlFor="t-te"
          hint="The invite can only be accepted by this email."
        >
          <input
            id="t-te"
            type="email"
            required
            className={inputCls}
            value={f.tenantEmail}
            onChange={(e) => set("tenantEmail", e.target.value)}
          />
        </Field>
        <Field label="Monthly rent (₹)" htmlFor="t-rent">
          <input
            id="t-rent"
            type="number"
            inputMode="numeric"
            min={1}
            required
            className={inputCls}
            value={f.rent}
            onChange={(e) => set("rent", e.target.value)}
          />
        </Field>
        <Field label="Rent due on day" htmlFor="t-due" hint="1–28, so it exists every month.">
          <select
            id="t-due"
            className={inputCls}
            value={f.dueDay}
            onChange={(e) => set("dueDay", e.target.value)}
          >
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Start date" htmlFor="t-start">
          <input
            id="t-start"
            type="date"
            required
            className={inputCls}
            value={f.startDate}
            onChange={(e) => set("startDate", e.target.value)}
          />
        </Field>
        <Field label="End date (optional)" htmlFor="t-end">
          <input
            id="t-end"
            type="date"
            className={inputCls}
            value={f.endDate}
            min={f.startDate}
            onChange={(e) => set("endDate", e.target.value)}
          />
        </Field>
        <Field
          label="Your UPI ID (optional)"
          htmlFor="t-upi"
          hint={
            upiInvalid ? (
              <span className="text-coral">That doesn't look like a UPI ID (name@bank).</span>
            ) : (
              "Shown only to your tenant so they can pay you directly."
            )
          }
        >
          <input
            id="t-upi"
            placeholder="yourname@okhdfcbank"
            className={inputCls}
            value={f.ownerUpiId}
            aria-invalid={upiInvalid}
            onChange={(e) => set("ownerUpiId", e.target.value)}
          />
        </Field>
        <Field
          label="Your PAN (optional)"
          htmlFor="t-pan"
          hint={
            panHint
              ? "Annual rent is above ₹1,00,000, so your tenant's employer will usually ask for your PAN on rent receipts for HRA."
              : "Usually only needed on receipts when annual rent is above ₹1,00,000."
          }
        >
          <input
            id="t-pan"
            placeholder="ABCDE1234F"
            maxLength={10}
            className={`${inputCls} uppercase`}
            value={f.ownerPan}
            onChange={(e) => set("ownerPan", e.target.value)}
          />
        </Field>
      </div>

      <label className="flex items-center gap-2 text-[13px] text-ink/75">
        <input
          type="checkbox"
          checked={f.sendInvite}
          onChange={(e) => set("sendInvite", e.target.checked)}
        />
        Email the tenant an invite link now
      </label>

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save tenancy
        </button>
        <button type="button" onClick={onCancel} className={secondaryBtn}>
          Cancel
        </button>
      </div>
      <p className="text-[11.5px] text-ink/45">
        Started on {fmtDate(f.startDate)}. You can edit details, end the tenancy, or resend the
        invite later.
      </p>
    </form>
  );
}
