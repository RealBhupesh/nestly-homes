import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Check, Copy, ExternalLink, Loader2, Printer, ShieldCheck, Trash2 } from "lucide-react";
import { pageHead } from "@/lib/site";
import {
  VERIFICATION_STEPS,
  deleteTenantVerification,
  getAgreement,
  listMyTenantVerifications,
  saveTenantVerification,
  type TenantVerificationRow,
} from "@/lib/agreements.functions";
import { endDate, formatDate } from "@/lib/agreement-template";

export const Route = createFileRoute("/_authenticated/dashboard/tenant-verification")({
  validateSearch: z.object({ agreementId: z.string().uuid().optional() }),
  component: TenantVerificationPage,
  head: () =>
    pageHead({
      title: "Tenant police verification",
      description:
        "Guide and form helper for informing Pune / Maharashtra police about a new tenant.",
      path: "/dashboard/tenant-verification",
    }),
});

const PORTALS = [
  {
    name: "Maharashtra Police — Citizen Portal",
    href: "https://citizen.mahapolice.gov.in",
    note: "Online services for citizens, including tenant information / verification.",
  },
  {
    name: "Pune City Police",
    href: "https://punepolice.gov.in",
    note: "For properties within Pune Police Commissionerate limits.",
  },
  {
    name: "Pimpri-Chinchwad Police",
    href: "https://pcpc.gov.in",
    note: "For properties in Pimpri-Chinchwad, Hinjewadi, Wakad, Chakan etc.",
  },
];

/** Fields typically asked in the police tenant information form. */
const FORM_FIELDS: { key: string; label: string; section: string; long?: boolean }[] = [
  { key: "owner_name", label: "Owner (landlord) full name", section: "Owner" },
  { key: "owner_phone", label: "Owner mobile", section: "Owner" },
  { key: "owner_address", label: "Owner address", section: "Owner", long: true },
  { key: "property_address", label: "Rented property address", section: "Property", long: true },
  { key: "police_station", label: "Local police station (jurisdiction)", section: "Property" },
  { key: "agreement_start", label: "Agreement start date", section: "Property" },
  { key: "agreement_end", label: "Agreement end date", section: "Property" },
  { key: "rent", label: "Monthly rent (₹)", section: "Property" },
  { key: "tenant_name", label: "Tenant full name", section: "Tenant" },
  { key: "tenant_phone", label: "Tenant mobile", section: "Tenant" },
  { key: "tenant_dob", label: "Tenant date of birth", section: "Tenant" },
  {
    key: "tenant_permanent_address",
    label: "Tenant permanent address",
    section: "Tenant",
    long: true,
  },
  {
    key: "tenant_id_type",
    label: "ID proof type (Aadhaar / passport / voter ID…)",
    section: "Tenant",
  },
  { key: "tenant_occupation", label: "Occupation & workplace / college", section: "Tenant" },
  {
    key: "occupants",
    label: "Other occupants (names, relation, age)",
    section: "Tenant",
    long: true,
  },
  { key: "reference_1", label: "Reference 1 (name, phone)", section: "References" },
  { key: "reference_2", label: "Reference 2 (name, phone)", section: "References" },
];

const input =
  "mt-1 h-10 w-full rounded-xl border border-ink/10 bg-background px-3 text-[14px] text-ink outline-none focus:border-ink/40";

const PRINT_CSS = `
@media print {
  body * { visibility: hidden !important; }
  .print-area, .print-area * { visibility: visible !important; }
  .print-area { position: absolute; inset: 0 auto auto 0; width: 100%; }
  .no-print { display: none !important; }
}`;

type Draft = {
  id?: string;
  agreementId: string | null;
  formData: Record<string, string>;
  checklist: Record<string, boolean>;
  status: TenantVerificationRow["status"];
  policeReference: string;
};

const emptyDraft = (): Draft => ({
  agreementId: null,
  formData: {},
  checklist: {},
  status: "in_progress",
  policeReference: "",
});

function TenantVerificationPage() {
  const { agreementId } = Route.useSearch();
  const listFn = useServerFn(listMyTenantVerifications);
  const saveFn = useServerFn(saveTenantVerification);
  const delFn = useServerFn(deleteTenantVerification);
  const getAgreementFn = useServerFn(getAgreement);

  const [rows, setRows] = useState<TenantVerificationRow[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await listFn();
        if (!alive) return;
        if ("unavailable" in r) {
          setUnavailable(true);
          setRows([]);
        } else {
          setRows(r.rows);
          const existing = agreementId ? r.rows.find((x) => x.agreement_id === agreementId) : null;
          if (existing) return setDraft(fromRow(existing));
        }
      } catch {
        if (alive) setRows([]);
      }
      if (!agreementId) return;
      try {
        const a = await getAgreementFn({ data: { id: agreementId } });
        if (!alive || "unavailable" in a || !a.agreement) return;
        const d = a.agreement.data;
        setDraft({
          ...emptyDraft(),
          agreementId,
          formData: {
            owner_name: d.licensor.name,
            owner_phone: d.licensor.phone,
            owner_address: d.licensor.address,
            property_address: [d.property.address, d.property.city, d.property.pincode]
              .filter(Boolean)
              .join(", "),
            agreement_start: d.startDate ? formatDate(d.startDate) : "",
            agreement_end: d.startDate ? formatDate(endDate(d.startDate, d.periodMonths)) : "",
            rent: d.rent ? String(d.rent) : "",
            tenant_name: d.licensee.name,
            tenant_phone: d.licensee.phone,
            tenant_permanent_address: d.licensee.address,
            tenant_id_type: d.licensee.idProof,
            tenant_occupation: d.licensee.occupation,
            occupants: d.occupantsNote,
          },
        });
      } catch {
        // prefill is best-effort
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agreementId]);

  const setField = (k: string, v: string) =>
    setDraft((d) => ({ ...d, formData: { ...d.formData, [k]: v.slice(0, 600) } }));

  const summary = useMemo(
    () => FORM_FIELDS.map((f) => `${f.label}: ${draft.formData[f.key]?.trim() || "—"}`).join("\n"),
    [draft.formData],
  );

  async function save() {
    setBusy(true);
    try {
      const res = await saveFn({
        data: {
          id: draft.id,
          agreementId: draft.agreementId,
          tenantName: draft.formData.tenant_name ?? "",
          propertyAddress: draft.formData.property_address ?? "",
          formData: Object.fromEntries(
            Object.entries(draft.formData).filter(([, v]) => v && v.trim()),
          ),
          checklist: draft.checklist,
          status: draft.status,
          policeReference: draft.policeReference || null,
        },
      });
      setDraft((d) => ({ ...d, id: res.id }));
      const r = await listFn();
      if (!("unavailable" in r)) setRows(r.rows);
      toast.success("Saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: TenantVerificationRow) {
    if (!confirm("Delete this checklist?")) return;
    try {
      await delFn({ data: { id: row.id } });
      setRows((r) => (r ?? []).filter((x) => x.id !== row.id));
      if (draft.id === row.id) setDraft(emptyDraft());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(summary);
      toast.success("Copied — paste it while filling the official form");
    } catch {
      toast.error("Copy failed — select the text and copy it manually");
    }
  }

  const sections = [...new Set(FORM_FIELDS.map((f) => f.section))];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <style>{PRINT_CSS}</style>
      <header className="no-print">
        <p className="text-[11px] uppercase tracking-[0.2em] text-ink/45">Paperwork</p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-ink sm:text-3xl">
          Tenant police verification
        </h1>
        <p className="mt-1 text-[13px] text-ink/60">
          In Pune (and across Maharashtra), Police Commissioner orders require owners to give the
          local police station details of their tenants. Not doing so can lead to penalties.
        </p>
      </header>

      <div
        role="note"
        className="no-print rounded-xl border border-ink/10 bg-cream/40 p-3 text-[12.5px] text-ink/75"
      >
        <strong>Nestly doesn't verify tenants or submit anything to the police for you.</strong>{" "}
        This page helps you get the details ready and keep track of the steps. You submit them
        yourself on the official portal or at the police station.
      </div>

      <section className="no-print rounded-2xl border border-ink/[0.08] bg-background p-4">
        <h2 className="text-[13px] font-semibold text-ink">How it works</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-ink/70">
          <li>Sign and register the leave & licence agreement.</li>
          <li>
            Collect a photo, self-attested ID and permanent-address proof from the tenant (and adult
            occupants).
          </li>
          <li>Fill the details below so you have them in one place.</li>
          <li>
            Submit online on the official portal (look for "Tenant Information" / "Tenant
            Verification"), or visit your local police station.
          </li>
          <li>Keep the acknowledgement or reference number.</li>
        </ol>
        <ul className="mt-4 grid gap-2 sm:grid-cols-3">
          {PORTALS.map((p) => (
            <li key={p.href}>
              <a
                href={p.href}
                target="_blank"
                rel="noopener noreferrer"
                className="block h-full rounded-xl border border-ink/10 p-3 hover:border-ink/30"
              >
                <span className="flex items-center gap-1 text-[12.5px] font-semibold text-ink">
                  {p.name} <ExternalLink className="h-3 w-3" aria-hidden />
                </span>
                <span className="mt-1 block text-[11.5px] text-ink/55">{p.note}</span>
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-ink/45">
          Portal layouts change. If you can't find the form, ask at your local police station.
        </p>
      </section>

      {unavailable ? (
        <p className="rounded-2xl border border-dashed border-ink/[0.12] p-6 text-center text-sm text-ink/60">
          Saving checklists is being switched on — check back soon. You can still use the guide and
          portal links above.
        </p>
      ) : (
        <>
          {rows && rows.length > 0 && (
            <section className="no-print">
              <h2 className="text-[13px] font-semibold text-ink">Your checklists</h2>
              <ul className="mt-2 grid gap-2">
                {rows.map((r) => {
                  const done = VERIFICATION_STEPS.filter((s) => r.checklist?.[s.key]).length;
                  return (
                    <li
                      key={r.id}
                      className={`flex items-center gap-3 rounded-xl border p-3 ${draft.id === r.id ? "border-ink/40" : "border-ink/10"}`}
                    >
                      <button
                        type="button"
                        onClick={() => setDraft(fromRow(r))}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-[13px] font-semibold text-ink">
                          {r.tenant_name || "Unnamed tenant"}
                        </p>
                        <p className="truncate text-[11.5px] text-ink/55">
                          {done}/{VERIFICATION_STEPS.length} steps · {r.status.replace("_", " ")}
                          {r.property_address ? ` · ${r.property_address}` : ""}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(r)}
                        aria-label="Delete checklist"
                        className="grid h-8 w-8 place-items-center rounded-full text-ink/45 hover:text-ink"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              {draft.id && (
                <button
                  type="button"
                  onClick={() => setDraft(emptyDraft())}
                  className="mt-2 text-[12px] font-medium text-primary hover:underline"
                >
                  + Start a new checklist
                </button>
              )}
            </section>
          )}
          {rows === null && <div className="h-24 animate-pulse rounded-2xl bg-ink/[0.05]" />}

          <section className="no-print rounded-2xl border border-ink/[0.08] bg-background p-4">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <ShieldCheck className="h-4 w-4 text-teal" aria-hidden /> Checklist
            </h2>
            <ul className="mt-3 space-y-2">
              {VERIFICATION_STEPS.map((s) => (
                <li key={s.key}>
                  <label className="flex items-start gap-2 text-[13px] text-ink/75">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4"
                      checked={Boolean(draft.checklist[s.key])}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          checklist: { ...d.checklist, [s.key]: e.target.checked },
                        }))
                      }
                    />
                    {s.label}
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-[12px] font-medium text-ink/70">
                Status
                <select
                  className={input}
                  value={draft.status}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, status: e.target.value as Draft["status"] }))
                  }
                >
                  <option value="in_progress">In progress</option>
                  <option value="submitted">Submitted to police</option>
                  <option value="completed">Completed</option>
                </select>
              </label>
              <label className="block text-[12px] font-medium text-ink/70">
                Police acknowledgement / reference no.
                <input
                  className={input}
                  maxLength={120}
                  value={draft.policeReference}
                  onChange={(e) => setDraft((d) => ({ ...d, policeReference: e.target.value }))}
                />
              </label>
            </div>
          </section>

          <section className="no-print rounded-2xl border border-ink/[0.08] bg-background p-4">
            <h2 className="text-[13px] font-semibold text-ink">Tenant information form details</h2>
            {draft.agreementId && (
              <p className="mt-1 text-[12px] text-ink/55">
                Prefilled from your{" "}
                <Link
                  to={"/dashboard/agreements/$agreementId" as never}
                  params={{ agreementId: draft.agreementId } as never}
                  className="font-medium text-primary hover:underline"
                >
                  agreement
                </Link>
                .
              </p>
            )}
            <p className="mt-1 text-[11.5px] text-ink/45">
              Don't type full Aadhaar or passport numbers here — enter those only on the official
              portal.
            </p>
            {sections.map((sec) => (
              <fieldset key={sec} className="mt-4">
                <legend className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">
                  {sec}
                </legend>
                <div className="mt-1 grid gap-3 sm:grid-cols-2">
                  {FORM_FIELDS.filter((f) => f.section === sec).map((f) => (
                    <label
                      key={f.key}
                      className={`block text-[12px] font-medium text-ink/70 ${f.long ? "sm:col-span-2" : ""}`}
                    >
                      {f.label}
                      <input
                        className={input}
                        maxLength={600}
                        value={draft.formData[f.key] ?? ""}
                        onChange={(e) => setField(f.key, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </section>

          <div className="no-print flex flex-wrap gap-2">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-semibold text-background hover:brightness-110 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Save checklist
            </button>
            <button
              type="button"
              onClick={copy}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-ink/10 px-4 text-[13px] font-semibold text-ink hover:border-ink/30"
            >
              <Copy className="h-4 w-4" /> Copy details
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-ink/10 px-4 text-[13px] font-semibold text-ink hover:border-ink/30"
            >
              <Printer className="h-4 w-4" /> Print
            </button>
          </div>

          <div className="print-area rounded-2xl border border-ink/[0.08] bg-white p-6 text-[13px] text-black">
            <h2 className="text-[15px] font-bold">
              Tenant information — details for police intimation
            </h2>
            <p className="text-[11px] italic">
              Prepared by the owner for submission on the official police portal / at the police
              station. Not an official form.
            </p>
            <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {FORM_FIELDS.map((f) => (
                <div key={f.key} className={f.long ? "sm:col-span-2" : ""}>
                  <dt className="text-[11px] text-black/60">{f.label}</dt>
                  <dd className="border-b border-black/20 pb-1">
                    {draft.formData[f.key]?.trim() || " "}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-6 text-[11px]">
              Owner signature: ____________________ Date: __________
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function fromRow(r: TenantVerificationRow): Draft {
  return {
    id: r.id,
    agreementId: r.agreement_id,
    formData: r.form_data ?? {},
    checklist: (r.checklist ?? {}) as Record<string, boolean>,
    status: r.status,
    policeReference: r.police_reference ?? "",
  };
}
