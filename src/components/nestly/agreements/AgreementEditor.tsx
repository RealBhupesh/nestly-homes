import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { FileText, Loader2, Plus, Printer, ShieldCheck, Trash2 } from "lucide-react";
import { saveAgreement } from "@/lib/agreements.functions";
import {
  MAX_LICENCE_MONTHS,
  estimateStampDuty,
  formatINR,
  missingForFinal,
  type AgreementData,
  type AgreementParty,
} from "@/lib/agreement-template";
import { AgreementDisclaimer, AgreementDocument, PRINT_CSS } from "./AgreementDocument";

export interface AgreementEditorInitial {
  id?: string;
  title: string;
  data: AgreementData;
  status: "draft" | "final";
  conversationId?: string | null;
}

const input =
  "mt-1 h-10 w-full rounded-xl border border-ink/10 bg-background px-3 text-[14px] text-ink outline-none focus:border-ink/40";
const area =
  "mt-1 w-full resize-y rounded-xl border border-ink/10 bg-background px-3 py-2 text-[14px] text-ink outline-none focus:border-ink/40";
const labelCls = "block text-[12px] font-medium text-ink/70";

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className={labelCls}>
      {label}
      {children}
      {hint && <span className="mt-0.5 block text-[11px] font-normal text-ink/45">{hint}</span>}
    </label>
  );
}

function num(v: string, max: number) {
  const n = Math.floor(Number(v.replace(/[^0-9.]/g, "")) || 0);
  return Math.min(max, Math.max(0, n));
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-2xl border border-ink/[0.08] bg-background p-4">
      <legend className="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink/50">
        {title}
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function PartyFields({
  who,
  value,
  onChange,
}: {
  who: "Licensor (owner)" | "Licensee (tenant)";
  value: AgreementParty;
  onChange: (p: AgreementParty) => void;
}) {
  const set = (k: keyof AgreementParty, v: string) => onChange({ ...value, [k]: v });
  return (
    <Section title={who}>
      <Field label="Full name">
        <input
          className={input}
          value={value.name}
          maxLength={120}
          onChange={(e) => set("name", e.target.value)}
        />
      </Field>
      <div className="grid grid-cols-[80px_1fr] gap-3">
        <Field label="Age">
          <input
            className={input}
            inputMode="numeric"
            value={value.age}
            maxLength={3}
            onChange={(e) => set("age", e.target.value.replace(/\D/g, ""))}
          />
        </Field>
        <Field label="Occupation">
          <input
            className={input}
            value={value.occupation}
            maxLength={80}
            onChange={(e) => set("occupation", e.target.value)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={who.startsWith("Licensee") ? "Permanent address" : "Address"}>
          <textarea
            className={area}
            rows={2}
            value={value.address}
            maxLength={400}
            onChange={(e) => set("address", e.target.value)}
          />
        </Field>
      </div>
      <Field label="Phone">
        <input
          className={input}
          inputMode="tel"
          value={value.phone}
          maxLength={20}
          onChange={(e) => set("phone", e.target.value)}
        />
      </Field>
      <Field
        label="ID proof (type & last 4 digits)"
        hint="e.g. Aadhaar XXXX-1234. Don't enter full numbers."
      >
        <input
          className={input}
          value={value.idProof}
          maxLength={80}
          onChange={(e) => set("idProof", e.target.value)}
        />
      </Field>
    </Section>
  );
}

export function AgreementEditor({ initial }: { initial: AgreementEditorInitial }) {
  const save = useServerFn(saveAgreement);
  const navigate = useNavigate();
  const [id, setId] = useState(initial.id);
  const [title, setTitle] = useState(initial.title);
  const [d, setD] = useState<AgreementData>(initial.data);
  const [status, setStatus] = useState(initial.status);
  const [role, setRole] = useState<"licensor" | "licensee">("licensor");
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [busy, setBusy] = useState(false);

  const upd = <K extends keyof AgreementData>(k: K, v: AgreementData[K]) =>
    setD((x) => ({ ...x, [k]: v }));
  const missing = missingForFinal(d);
  const stamp = estimateStampDuty(d);

  async function persist(nextStatus: "draft" | "final") {
    if (busy) return;
    setBusy(true);
    try {
      const res = await save({
        data: {
          id,
          title: title.trim() || "Leave and licence agreement",
          data: d,
          status: nextStatus,
          role,
          conversationId: id ? undefined : (initial.conversationId ?? undefined),
        },
      });
      setStatus(nextStatus);
      toast.success(nextStatus === "final" ? "Marked as final" : "Draft saved");
      if (!id) {
        setId(res.id);
        void navigate({
          to: "/dashboard/agreements/$agreementId" as never,
          params: { agreementId: res.id } as never,
          replace: true,
        });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  function printNow() {
    setTab("preview");
    setTimeout(() => window.print(), 50);
  }

  return (
    <div className="space-y-5">
      <style>{PRINT_CSS}</style>
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <Link
            to={"/dashboard/agreements" as never}
            className="text-[12px] font-medium text-ink/55 hover:text-ink"
          >
            ← All agreements
          </Link>
          <label className="sr-only" htmlFor="agreement-title">
            Agreement title
          </label>
          <input
            id="agreement-title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full bg-transparent font-display text-2xl font-semibold text-ink outline-none"
          />
          <p className="mt-0.5 text-[12px] text-ink/55">
            {status === "final" ? "Final" : "Draft"}
            {id ? "" : " · not saved yet"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => persist("draft")}
            disabled={busy}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-ink/10 px-4 text-[13px] font-semibold text-ink hover:border-ink/30 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save draft
          </button>
          <button
            type="button"
            onClick={() => persist("final")}
            disabled={busy || missing.length > 0}
            title={missing.length ? `Missing: ${missing.join(", ")}` : undefined}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-ink/10 px-4 text-[13px] font-semibold text-ink hover:border-ink/30 disabled:opacity-50"
          >
            Mark final
          </button>
          <button
            type="button"
            onClick={printNow}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-semibold text-background hover:brightness-110"
          >
            <Printer className="h-4 w-4" /> Print / Save PDF
          </button>
        </div>
      </div>

      <AgreementDisclaimer className="no-print" />

      <div
        className="no-print inline-flex rounded-full border border-ink/10 p-1 text-[12.5px]"
        role="tablist"
      >
        {(["edit", "preview"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-full px-4 py-1.5 capitalize ${tab === t ? "bg-ink text-background" : "text-ink/70"}`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "edit" ? (
        <div className="no-print grid gap-4">
          {!id && !initial.conversationId && (
            <Section title="You are the">
              <div className="flex gap-2 sm:col-span-2">
                {(["licensor", "licensee"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={role === r}
                    onClick={() => setRole(r)}
                    className={`rounded-full border px-4 py-1.5 text-[13px] font-medium ${role === r ? "border-ink bg-ink text-background" : "border-ink/10 text-ink/75"}`}
                  >
                    {r === "licensor" ? "Owner (licensor)" : "Tenant (licensee)"}
                  </button>
                ))}
              </div>
            </Section>
          )}
          <PartyFields
            who="Licensor (owner)"
            value={d.licensor}
            onChange={(p) => upd("licensor", p)}
          />
          <PartyFields
            who="Licensee (tenant)"
            value={d.licensee}
            onChange={(p) => upd("licensee", p)}
          />

          <Section title="Property">
            <div className="sm:col-span-2">
              <Field label="Full address (flat no., building, society, road, area)">
                <textarea
                  className={area}
                  rows={2}
                  maxLength={500}
                  value={d.property.address}
                  onChange={(e) => upd("property", { ...d.property, address: e.target.value })}
                />
              </Field>
            </div>
            <Field label="City">
              <input
                className={input}
                value={d.property.city}
                maxLength={80}
                onChange={(e) => upd("property", { ...d.property, city: e.target.value })}
              />
            </Field>
            <Field label="PIN code">
              <input
                className={input}
                inputMode="numeric"
                value={d.property.pincode}
                maxLength={6}
                onChange={(e) =>
                  upd("property", { ...d.property, pincode: e.target.value.replace(/\D/g, "") })
                }
              />
            </Field>
            <Field label="Description" hint="e.g. 2 BHK flat on the 4th floor, with one parking">
              <input
                className={input}
                value={d.property.description}
                maxLength={300}
                onChange={(e) => upd("property", { ...d.property, description: e.target.value })}
              />
            </Field>
            <Field label="Carpet area (sq. ft.)">
              <input
                className={input}
                inputMode="numeric"
                value={d.property.carpetAreaSqft}
                maxLength={8}
                onChange={(e) =>
                  upd("property", {
                    ...d.property,
                    carpetAreaSqft: e.target.value.replace(/\D/g, ""),
                  })
                }
              />
            </Field>
          </Section>

          <Section title="Licence period & money">
            <Field label="Start date">
              <input
                type="date"
                className={input}
                value={d.startDate}
                onChange={(e) => upd("startDate", e.target.value)}
              />
            </Field>
            <Field
              label="Period (months)"
              hint={`Maximum ${MAX_LICENCE_MONTHS}. 11 months is common.`}
            >
              <input
                className={input}
                inputMode="numeric"
                value={String(d.periodMonths)}
                onChange={(e) =>
                  upd("periodMonths", Math.max(1, num(e.target.value, MAX_LICENCE_MONTHS)))
                }
              />
            </Field>
            <Field label="Monthly licence fee (₹)">
              <input
                className={input}
                inputMode="numeric"
                value={d.rent ? String(d.rent) : ""}
                onChange={(e) => upd("rent", num(e.target.value, 10_000_000))}
              />
            </Field>
            <Field label="Due on day of month">
              <input
                className={input}
                inputMode="numeric"
                value={String(d.rentDueDay)}
                onChange={(e) => upd("rentDueDay", Math.max(1, num(e.target.value, 28)))}
              />
            </Field>
            <Field label="Security deposit (₹)">
              <input
                className={input}
                inputMode="numeric"
                value={d.deposit ? String(d.deposit) : ""}
                onChange={(e) => upd("deposit", num(e.target.value, 100_000_000))}
              />
            </Field>
            <Field
              label="Yearly escalation (%)"
              hint="Applies only if the period is over 12 months."
            >
              <input
                className={input}
                inputMode="decimal"
                value={String(d.escalationPct)}
                onChange={(e) =>
                  upd("escalationPct", Math.min(50, Math.max(0, Number(e.target.value) || 0)))
                }
              />
            </Field>
            <Field label="Lock-in (months)">
              <input
                className={input}
                inputMode="numeric"
                value={String(d.lockInMonths)}
                onChange={(e) => upd("lockInMonths", num(e.target.value, d.periodMonths))}
              />
            </Field>
            <Field label="Notice period (months)">
              <input
                className={input}
                inputMode="numeric"
                value={String(d.noticeMonths)}
                onChange={(e) => upd("noticeMonths", num(e.target.value, 6))}
              />
            </Field>
            <p className="rounded-xl bg-ink/[0.03] p-3 text-[12px] text-ink/65 sm:col-span-2">
              Indicative stamp duty: <strong>{formatINR(stamp.stampDuty)}</strong> + registration
              fee ≈ {formatINR(stamp.registrationFee)}. Confirm on IGR Maharashtra before paying.
            </p>
          </Section>

          <Section title="Maintenance & utilities">
            <label className="flex items-center gap-2 text-[13px] text-ink/75 sm:col-span-2">
              <input
                type="checkbox"
                checked={d.maintenanceIncluded}
                onChange={(e) => upd("maintenanceIncluded", e.target.checked)}
                className="h-4 w-4"
              />
              Society maintenance is included in the licence fee
            </label>
            {!d.maintenanceIncluded && (
              <>
                <Field label="Maintenance per month (₹)">
                  <input
                    className={input}
                    inputMode="numeric"
                    value={d.maintenanceAmount ? String(d.maintenanceAmount) : ""}
                    onChange={(e) => upd("maintenanceAmount", num(e.target.value, 1_000_000))}
                  />
                </Field>
                <Field label="Maintenance paid by">
                  <PayerSelect
                    value={d.maintenancePaidBy}
                    onChange={(v) => upd("maintenancePaidBy", v)}
                  />
                </Field>
              </>
            )}
            <Field label="Electricity paid by">
              <PayerSelect
                value={d.electricityPaidBy}
                onChange={(v) => upd("electricityPaidBy", v)}
              />
            </Field>
            <Field label="Water paid by">
              <PayerSelect value={d.waterPaidBy} onChange={(v) => upd("waterPaidBy", v)} />
            </Field>
            <Field label="Piped gas paid by">
              <PayerSelect value={d.gasPaidBy} onChange={(v) => upd("gasPaidBy", v)} />
            </Field>
            <Field label="Other utility notes">
              <input
                className={input}
                maxLength={500}
                value={d.utilitiesNote}
                onChange={(e) => upd("utilitiesNote", e.target.value)}
              />
            </Field>
          </Section>

          <Section title="Occupants">
            <Field label="Maximum occupants">
              <input
                className={input}
                inputMode="numeric"
                value={String(d.permittedOccupants)}
                onChange={(e) => upd("permittedOccupants", Math.max(1, num(e.target.value, 30)))}
              />
            </Field>
            <Field label="Names / relationship (optional)">
              <input
                className={input}
                maxLength={300}
                value={d.occupantsNote}
                onChange={(e) => upd("occupantsNote", e.target.value)}
              />
            </Field>
          </Section>

          <fieldset className="rounded-2xl border border-ink/[0.08] bg-background p-4">
            <legend className="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink/50">
              Furniture & fittings inventory
            </legend>
            <ul className="space-y-2">
              {d.furniture.map((f, i) => (
                <li key={i} className="flex gap-2">
                  <label className="sr-only" htmlFor={`furn-${i}`}>
                    Item {i + 1}
                  </label>
                  <input
                    id={`furn-${i}`}
                    className={`${input} mt-0 flex-1`}
                    value={f.item}
                    maxLength={80}
                    placeholder="e.g. Double bed with mattress"
                    onChange={(e) =>
                      upd(
                        "furniture",
                        d.furniture.map((x, j) => (j === i ? { ...x, item: e.target.value } : x)),
                      )
                    }
                  />
                  <label className="sr-only" htmlFor={`furn-qty-${i}`}>
                    Quantity
                  </label>
                  <input
                    id={`furn-qty-${i}`}
                    className={`${input} mt-0 w-20`}
                    inputMode="numeric"
                    value={String(f.qty)}
                    onChange={(e) =>
                      upd(
                        "furniture",
                        d.furniture.map((x, j) =>
                          j === i ? { ...x, qty: num(e.target.value, 999) } : x,
                        ),
                      )
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Remove item ${i + 1}`}
                    onClick={() =>
                      upd(
                        "furniture",
                        d.furniture.filter((_, j) => j !== i),
                      )
                    }
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-ink/10 text-ink/60 hover:text-ink"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={d.furniture.length >= 80}
              onClick={() => upd("furniture", [...d.furniture, { item: "", qty: 1 }])}
              className="mt-3 inline-flex items-center gap-1 rounded-full border border-ink/10 px-3 py-1.5 text-[12.5px] font-medium text-ink hover:border-ink/30"
            >
              <Plus className="h-3.5 w-3.5" /> Add item
            </button>
          </fieldset>

          <Section title="Witnesses & extra terms">
            {[0, 1].map((i) => (
              <div key={i} className="grid gap-2">
                <Field label={`Witness ${i + 1} name`}>
                  <input
                    className={input}
                    maxLength={120}
                    value={d.witnesses[i]?.name ?? ""}
                    onChange={(e) => {
                      const w = [...d.witnesses];
                      w[i] = { name: e.target.value, address: w[i]?.address ?? "" };
                      upd("witnesses", w);
                    }}
                  />
                </Field>
                <Field label={`Witness ${i + 1} address`}>
                  <input
                    className={input}
                    maxLength={300}
                    value={d.witnesses[i]?.address ?? ""}
                    onChange={(e) => {
                      const w = [...d.witnesses];
                      w[i] = { name: w[i]?.name ?? "", address: e.target.value };
                      upd("witnesses", w);
                    }}
                  />
                </Field>
              </div>
            ))}
            <div className="sm:col-span-2">
              <Field label="Additional terms (optional)">
                <textarea
                  className={area}
                  rows={3}
                  maxLength={3000}
                  value={d.extraTerms}
                  onChange={(e) => upd("extraTerms", e.target.value)}
                />
              </Field>
            </div>
          </Section>

          {missing.length > 0 && (
            <p className="text-[12px] text-ink/55">To mark final, fill: {missing.join(", ")}.</p>
          )}
        </div>
      ) : (
        <div className="print-area overflow-x-auto rounded-2xl border border-ink/[0.08] bg-white shadow-sm">
          <AgreementDocument data={d} />
        </div>
      )}

      {id && (
        <div className="no-print flex flex-wrap items-center gap-3 rounded-2xl border border-ink/[0.08] bg-background p-4 text-[13px] text-ink/70">
          <ShieldCheck className="h-4 w-4 text-teal" aria-hidden />
          <span className="flex-1">
            Next: register the agreement, then inform the police about the tenant.
          </span>
          <Link
            to={"/dashboard/tenant-verification" as never}
            search={{ agreementId: id } as never}
            className="inline-flex items-center gap-1 rounded-full border border-ink/10 px-3 py-1.5 text-[12.5px] font-semibold text-ink hover:border-ink/30"
          >
            <FileText className="h-3.5 w-3.5" /> Tenant police verification
          </Link>
        </div>
      )}
    </div>
  );
}

function PayerSelect({
  value,
  onChange,
}: {
  value: "licensor" | "licensee";
  onChange: (v: "licensor" | "licensee") => void;
}) {
  return (
    <select
      className={input}
      value={value}
      onChange={(e) => onChange(e.target.value as "licensor" | "licensee")}
    >
      <option value="licensee">Licensee (tenant)</option>
      <option value="licensor">Licensor (owner)</option>
    </select>
  );
}
