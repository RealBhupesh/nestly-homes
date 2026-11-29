import {
  IGR_URL,
  amountInWords,
  endDate,
  estimateStampDuty,
  formatDate,
  formatINR,
  rentSchedule,
  type AgreementData,
  type AgreementParty,
} from "@/lib/agreement-template";

const BLANK = "________________";

function v(s: string | number | null | undefined, blank = BLANK) {
  const t = typeof s === "number" ? String(s) : (s ?? "").trim();
  return t ? t : blank;
}

function partyLine(p: AgreementParty) {
  const bits = [
    v(p.name),
    p.age ? `aged about ${p.age} years` : null,
    p.occupation ? `occupation: ${p.occupation}` : null,
    `residing at ${v(p.address)}`,
  ].filter(Boolean);
  return bits.join(", ");
}

function payer(who: "licensor" | "licensee") {
  return who === "licensor" ? "the Licensor" : "the Licensee";
}

/** Disclaimer shown on screen and on the printed copy. */
export function AgreementDisclaimer({ className = "" }: { className?: string }) {
  return (
    <div
      role="note"
      className={`rounded-xl border border-coral/30 bg-coral/[0.06] p-3 text-[12.5px] leading-relaxed text-ink ${className}`}
    >
      <strong>This is a template, not legal advice.</strong> It follows the usual structure of a
      Maharashtra leave and licence agreement, but every situation is different. Under Section 55
      of the Maharashtra Rent Control Act, 1999, a leave and licence agreement must be in writing
      and <strong>registered</strong> — an unregistered agreement can expose the licensor to
      penalties. Pay the applicable stamp duty and register it (for example through IGR
      Maharashtra's online e-registration at{" "}
      <a href={IGR_URL} target="_blank" rel="noopener noreferrer" className="underline">
        igrmaharashtra.gov.in
      </a>
      ). Have a lawyer review it if you're unsure.
    </div>
  );
}

/** Printable leave & licence agreement. Wrap in an element with class "print-area". */
export function AgreementDocument({ data: d }: { data: AgreementData }) {
  const end = endDate(d.startDate, d.periodMonths);
  const schedule = rentSchedule(d);
  const stamp = estimateStampDuty(d);
  const furniture = d.furniture.filter((f) => f.item.trim());
  const util = (label: string, who: "licensor" | "licensee") => `${label}: ${payer(who)}`;
  let clause = 0;
  const n = () => ++clause;

  return (
    <article className="agreement-doc mx-auto max-w-[780px] bg-white p-6 font-serif text-[13.5px] leading-[1.7] text-black sm:p-10">
      <h1 className="text-center text-lg font-bold uppercase tracking-wide">
        Leave and Licence Agreement
      </h1>
      <p className="mt-1 text-center text-[12px] italic">
        (Under Section 55 of the Maharashtra Rent Control Act, 1999)
      </p>

      <p className="mt-6">
        This Agreement of Leave and Licence is made and executed at{" "}
        <strong>{v(d.property.city, "Pune")}</strong> on this ____ day of ____________, 20____.
      </p>

      <p className="mt-4 font-semibold">BETWEEN</p>
      <p>
        <strong>{partyLine(d.licensor)}</strong>, hereinafter called <strong>"the Licensor"</strong>{" "}
        (which expression shall, unless repugnant to the context, include their heirs, executors,
        administrators and assigns) of the ONE PART;
      </p>
      <p className="mt-3 font-semibold">AND</p>
      <p>
        <strong>{partyLine(d.licensee)}</strong>, hereinafter called{" "}
        <strong>"the Licensee"</strong> (which expression shall, unless repugnant to the context,
        include their heirs, executors and administrators) of the OTHER PART.
      </p>

      <p className="mt-4">
        <strong>WHEREAS</strong> the Licensor is the lawful owner of, and otherwise well and
        sufficiently entitled to, the premises described in the Schedule below (
        <strong>"the Licensed Premises"</strong>);
      </p>
      <p className="mt-2">
        <strong>AND WHEREAS</strong> the Licensee has requested the Licensor to grant leave and
        licence to use and occupy the Licensed Premises for residential purposes only, on a
        temporary basis, and the Licensor has agreed to do so on the following terms and
        conditions.
      </p>

      <p className="mt-4 font-semibold">NOW THIS AGREEMENT WITNESSETH AS FOLLOWS:</p>
      <ol className="mt-2 list-none space-y-3 pl-0">
        <li>
          <strong>{n()}. Period.</strong> The licence is granted for a period of{" "}
          <strong>{d.periodMonths} months</strong> commencing from{" "}
          <strong>{formatDate(d.startDate || null)}</strong> and ending on{" "}
          <strong>{formatDate(end)}</strong>. The licence may be renewed only by a fresh written
          agreement on mutually agreed terms.
        </li>
        <li>
          <strong>{n()}. Licence fee.</strong> The Licensee shall pay the Licensor a monthly
          licence fee of <strong>{formatINR(d.rent)}</strong> (Rupees {amountInWords(d.rent)}{" "}
          only), in advance, on or before the <strong>{d.rentDueDay}</strong> day of each English
          calendar month, by bank transfer / cheque / UPI to the Licensor's account against a
          receipt.
          {schedule.length > 1 && (
            <>
              {" "}
              The licence fee shall increase by <strong>{d.escalationPct}%</strong> every 12
              months, as follows:
              <span className="mt-1 block">
                {schedule.map((r) => (
                  <span key={r.fromMonth} className="block pl-4">
                    Months {r.fromMonth}–{r.toMonth}: {formatINR(r.rent)} per month
                  </span>
                ))}
              </span>
            </>
          )}
        </li>
        <li>
          <strong>{n()}. Security deposit.</strong> The Licensee has paid / shall pay the Licensor
          an interest-free refundable security deposit of <strong>{formatINR(d.deposit)}</strong>{" "}
          (Rupees {amountInWords(d.deposit)} only). The deposit shall be refunded to the Licensee
          at the time of the Licensee vacating and handing over peaceful possession of the
          Licensed Premises, after deducting only legitimate dues (unpaid licence fee, unpaid
          utility bills, or the cost of repairing damage beyond normal wear and tear), with an
          itemised statement of any deductions.
        </li>
        <li>
          <strong>{n()}. Lock-in.</strong>{" "}
          {d.lockInMonths > 0 ? (
            <>
              Neither party shall terminate this agreement during the first{" "}
              <strong>{d.lockInMonths} months</strong> (the lock-in period), except for a breach
              of its terms. If the Licensee vacates during the lock-in period, the Licensee shall
              pay the licence fee for the remainder of the lock-in period.
            </>
          ) : (
            <>There is no lock-in period.</>
          )}
        </li>
        <li>
          <strong>{n()}. Notice.</strong> After the lock-in period (if any), either party may
          terminate this agreement by giving <strong>{d.noticeMonths} month(s)</strong> written
          notice to the other.
        </li>
        <li>
          <strong>{n()}. Maintenance.</strong>{" "}
          {d.maintenanceIncluded ? (
            <>
              Society maintenance charges are included in the licence fee and shall be paid by
              the Licensor.
            </>
          ) : (
            <>
              Society maintenance charges of{" "}
              <strong>{d.maintenanceAmount ? formatINR(d.maintenanceAmount) : BLANK}</strong> per
              month shall be paid by <strong>{payer(d.maintenancePaidBy)}</strong>.
            </>
          )}{" "}
          Property tax and major structural repairs shall be the responsibility of the Licensor.
        </li>
        <li>
          <strong>{n()}. Utilities.</strong> Charges for utilities consumed during the licence
          period shall be borne as follows — {util("electricity", d.electricityPaidBy)};{" "}
          {util("water", d.waterPaidBy)}; {util("piped gas", d.gasPaidBy)}.
          {d.utilitiesNote && <> {d.utilitiesNote}</>} Bills shall be paid on or before their due
          dates and paid receipts shown to the other party on request.
        </li>
        <li>
          <strong>{n()}. Use and occupants.</strong> The Licensed Premises shall be used for
          residential purposes only, by the Licensee and not more than{" "}
          <strong>{d.permittedOccupants}</strong> person(s) in total
          {d.occupantsNote ? <> ({d.occupantsNote})</> : null}. The Licensee shall not carry on
          any illegal or commercial activity in the premises.
        </li>
        <li>
          <strong>{n()}. No tenancy created.</strong> This agreement is a licence only. Nothing in
          it shall be construed as creating a tenancy, sub-tenancy, lease or any other interest
          in the Licensed Premises in favour of the Licensee. Legal possession remains with the
          Licensor.
        </li>
        <li>
          <strong>{n()}. No sub-licensing.</strong> The Licensee shall not sub-let, sub-license,
          assign or part with possession of the Licensed Premises or any part of it.
        </li>
        <li>
          <strong>{n()}. Care of the premises.</strong> The Licensee shall keep the premises,
          fittings and furniture in good and clean condition, shall not make structural
          alterations without the Licensor's written consent, and shall carry out minor day-to-day
          repairs at their own cost. Damage beyond normal wear and tear shall be made good by the
          Licensee.
        </li>
        <li>
          <strong>{n()}. Society rules.</strong> The Licensee shall abide by the rules and bye-laws
          of the housing society / building and shall not cause nuisance or annoyance to
          neighbours.
        </li>
        <li>
          <strong>{n()}. Inspection.</strong> The Licensor or their authorised representative may
          inspect the premises at a reasonable time with prior notice to the Licensee.
        </li>
        <li>
          <strong>{n()}. Police intimation.</strong> The Licensor shall inform the local police
          station about the Licensee as required by the orders of the Commissioner of Police,
          and the Licensee shall provide the necessary documents and photographs for this.
        </li>
        <li>
          <strong>{n()}. Handing back possession.</strong> On expiry or earlier termination of the
          licence, the Licensee shall remove their belongings and hand over vacant and peaceful
          possession of the Licensed Premises, with the furniture and fittings listed below, to
          the Licensor. If the Licensee fails to do so, the Licensor shall be entitled to the
          remedies provided under Section 24 of the Maharashtra Rent Control Act, 1999.
        </li>
        <li>
          <strong>{n()}. Registration and costs.</strong> This agreement shall be registered with
          the Sub-Registrar of Assurances / through IGR Maharashtra e-registration. Stamp duty
          and registration charges shall be borne ________________ (equally / by the Licensor /
          by the Licensee).
        </li>
        {d.extraTerms.trim() && (
          <li>
            <strong>{n()}. Additional terms.</strong>{" "}
            <span className="whitespace-pre-line">{d.extraTerms}</span>
          </li>
        )}
      </ol>

      <h2 className="mt-8 text-center text-[14px] font-bold uppercase">
        Schedule I — The Licensed Premises
      </h2>
      <p className="mt-2">
        {d.property.description ? <>{d.property.description}, </> : null}
        {d.property.carpetAreaSqft ? <>admeasuring about {d.property.carpetAreaSqft} sq. ft. carpet area, </> : null}
        situated at <strong>{v(d.property.address)}</strong>, {v(d.property.city, "Pune")}
        {d.property.pincode ? ` – ${d.property.pincode}` : ""}, Maharashtra.
      </p>

      <h2 className="mt-6 text-center text-[14px] font-bold uppercase">
        Schedule II — Furniture and fittings
      </h2>
      {furniture.length ? (
        <table className="mt-2 w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th className="border border-black px-2 py-1 text-left">Sr.</th>
              <th className="border border-black px-2 py-1 text-left">Item</th>
              <th className="border border-black px-2 py-1 text-right">Qty</th>
            </tr>
          </thead>
          <tbody>
            {furniture.map((f, i) => (
              <tr key={`${f.item}-${i}`}>
                <td className="border border-black px-2 py-1">{i + 1}</td>
                <td className="border border-black px-2 py-1">{f.item}</td>
                <td className="border border-black px-2 py-1 text-right">{f.qty}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-2">Nil / unfurnished, except standard fixtures and fittings.</p>
      )}

      <p className="mt-8">
        IN WITNESS WHEREOF the parties have signed this agreement on the day and year first
        written above.
      </p>
      <div className="mt-6 grid grid-cols-1 gap-8 sm:grid-cols-2 print:grid-cols-2">
        <div>
          <p>Signed by the within-named LICENSOR</p>
          <p className="mt-10 border-t border-black pt-1">{v(d.licensor.name)}</p>
        </div>
        <div>
          <p>Signed by the within-named LICENSEE</p>
          <p className="mt-10 border-t border-black pt-1">{v(d.licensee.name)}</p>
        </div>
      </div>
      <p className="mt-8 font-semibold">Witnesses:</p>
      <div className="mt-2 grid grid-cols-1 gap-8 sm:grid-cols-2 print:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i}>
            <p>
              {i + 1}. Name: {v(d.witnesses[i]?.name)}
            </p>
            <p>Address: {v(d.witnesses[i]?.address)}</p>
            <p className="mt-8 border-t border-black pt-1">Signature</p>
          </div>
        ))}
      </div>

      <div className="mt-10 border-t border-black/40 pt-4 text-[11.5px] leading-relaxed">
        <p>
          <strong>Indicative costs (verify before paying):</strong> stamp duty under Article 36A
          of the Maharashtra Stamp Act ≈ <strong>{formatINR(stamp.stampDuty)}</strong> (0.25% of
          total licence fee {formatINR(stamp.rentTotal)} + notional interest on deposit{" "}
          {formatINR(stamp.depositInterest)}); registration fee typically{" "}
          {formatINR(stamp.registrationFee)} in municipal-corporation areas, plus
          document-handling charges. Confirm the exact amount on {IGR_URL.replace("https://", "")}.
        </p>
        <p className="mt-2">
          Generated with Nestly's template. This is not legal advice. The agreement must be
          registered under Section 55 of the Maharashtra Rent Control Act, 1999.
        </p>
      </div>
    </article>
  );
}

/** Print CSS: only `.print-area` is printed (browser "Save as PDF"). */
export const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 16mm; }
  body * { visibility: hidden !important; }
  .print-area, .print-area * { visibility: visible !important; }
  .print-area { position: absolute; inset: 0 auto auto 0; width: 100%; }
  .no-print { display: none !important; }
  .agreement-doc { padding: 0 !important; max-width: none !important; box-shadow: none !important; }
}
`;
