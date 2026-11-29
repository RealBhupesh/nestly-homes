import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowUpRight, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { InfoPage } from "@/components/nestly/InfoPage";
import { useAuth } from "@/hooks/use-auth";
import { pageHead } from "@/lib/site";
import { SERVICES, type ServiceDef, type ServiceId } from "@/lib/services-catalog";
import { getServicePartnerLinks, submitServiceRequest } from "@/lib/services.functions";
import { Field, inputCls, primaryBtn, secondaryBtn } from "@/components/money/MoneyUI";

export const Route = createFileRoute("/services")({
  head: () =>
    pageHead({
      title: "Move-in services",
      description:
        "Packers & movers, deep cleaning, furniture rental, rental agreement and police verification help for your move in Pune.",
      path: "/services",
    }),
  component: ServicesPage,
});

function ServicesPage() {
  const getLinks = useServerFn(getServicePartnerLinks);
  const [links, setLinks] = useState<Partial<Record<ServiceId, string | null>>>({});
  const [open, setOpen] = useState<ServiceId | null>(null);

  useEffect(() => {
    getLinks()
      .then(setLinks)
      .catch(() => setLinks({}));
  }, [getLinks]);

  return (
    <InfoPage
      eyebrow="Services"
      title="Help with your move"
      intro={
        <p>
          Tell us what you need and our team will get back to you, usually within two working days.
          Requests are free and you're under no obligation. Where we work with a partner, you can
          also book with them directly. We don't list prices we haven't confirmed.
        </p>
      }
    >
      <ul className="grid gap-4">
        {SERVICES.map((s) => (
          <li key={s.id} className="rounded-2xl border border-ink/10 bg-card p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-[16px] font-semibold text-ink">
                  {s.title}
                  {s.mode === "waitlist" && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      Coming soon
                    </span>
                  )}
                </h2>
                <p className="mt-1 text-[14px] leading-relaxed text-ink/65">{s.summary}</p>
                {s.internalLink && (
                  <Link
                    to={s.internalLink.to as never}
                    className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-coral hover:underline"
                  >
                    {s.internalLink.label} <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {links[s.id] && (
                  <a
                    href={links[s.id]!}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    className={secondaryBtn}
                  >
                    Book with our partner <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  onClick={() => setOpen(open === s.id ? null : s.id)}
                  aria-expanded={open === s.id}
                  className={primaryBtn}
                >
                  {s.mode === "waitlist" ? "Join waitlist" : "Request a callback"}
                </button>
              </div>
            </div>
            {open === s.id && <RequestForm service={s} onDone={() => setOpen(null)} />}
          </li>
        ))}
      </ul>
      <p className="text-[12.5px] leading-relaxed text-ink/50">
        Partner links may earn Nestly a referral fee; that never changes what you pay. Services are
        provided by independent businesses, not by Nestly. Deposit protection will only launch with
        a regulated escrow partner.
      </p>
    </InfoPage>
  );
}

function RequestForm({ service: s, onDone }: { service: ServiceDef; onDone: () => void }) {
  const { user, loading } = useAuth();
  const submit = useServerFn(submitServiceRequest);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [f, setF] = useState({
    city: "Pune",
    area: "",
    preferredDate: "",
    notes: "",
    contactPhone: "",
    contactEmail: "",
    website: "",
  });
  useEffect(() => {
    if (user?.email) setF((c) => (c.contactEmail ? c : { ...c, contactEmail: user.email ?? "" }));
  }, [user]);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  if (loading) return <p className="mt-4 text-sm text-ink/50">Loading…</p>;
  if (!user)
    return (
      <div className="mt-4 rounded-xl bg-muted/50 p-4 text-[14px] text-ink/70">
        Please{" "}
        <Link
          to="/auth"
          search={{ redirect: "/services" }}
          className="font-medium text-coral hover:underline"
        >
          sign in
        </Link>{" "}
        so we can keep track of your request.
      </div>
    );
  if (sent)
    return (
      <p className="mt-4 flex items-center gap-2 rounded-xl bg-teal/10 p-4 text-[14px] text-teal">
        <CheckCircle2 className="h-4 w-4" />
        {s.mode === "waitlist"
          ? "You're on the waitlist. We'll email you when it launches."
          : "Request received. We'll be in touch soon."}
      </p>
    );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!f.contactPhone.trim() && !f.contactEmail.trim())
      return toast.error("Add a phone number or email so we can reach you.");
    setBusy(true);
    try {
      await submit({
        data: {
          service: s.id,
          city: f.city,
          area: f.area || null,
          preferredDate: f.preferredDate || null,
          notes: f.notes || null,
          contactPhone: f.contactPhone.trim() || null,
          contactEmail: f.contactEmail.trim() || null,
          website: f.website,
        },
      });
      setSent(true);
      setTimeout(onDone, 4000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't send your request.");
    } finally {
      setBusy(false);
    }
  }

  const id = `svc-${s.id}`;
  return (
    <form
      onSubmit={onSubmit}
      className="mt-5 grid gap-4 border-t border-ink/10 pt-5 sm:grid-cols-2"
    >
      <Field label="City" htmlFor={`${id}-city`}>
        <input
          id={`${id}-city`}
          required
          maxLength={80}
          className={inputCls}
          value={f.city}
          onChange={(e) => set("city", e.target.value)}
        />
      </Field>
      <Field label="Area (optional)" htmlFor={`${id}-area`}>
        <input
          id={`${id}-area`}
          maxLength={120}
          placeholder="e.g. Baner"
          className={inputCls}
          value={f.area}
          onChange={(e) => set("area", e.target.value)}
        />
      </Field>
      {s.wantsDate && (
        <Field label="Preferred date (optional)" htmlFor={`${id}-date`}>
          <input
            id={`${id}-date`}
            type="date"
            className={inputCls}
            value={f.preferredDate}
            onChange={(e) => set("preferredDate", e.target.value)}
          />
        </Field>
      )}
      <Field label="Phone" htmlFor={`${id}-phone`}>
        <input
          id={`${id}-phone`}
          type="tel"
          inputMode="tel"
          maxLength={20}
          placeholder="+91 98xxxxxxxx"
          className={inputCls}
          value={f.contactPhone}
          onChange={(e) => set("contactPhone", e.target.value)}
        />
      </Field>
      <Field label="Email" htmlFor={`${id}-email`}>
        <input
          id={`${id}-email`}
          type="email"
          className={inputCls}
          value={f.contactEmail}
          onChange={(e) => set("contactEmail", e.target.value)}
        />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Details" htmlFor={`${id}-notes`}>
          <textarea
            id={`${id}-notes`}
            rows={3}
            maxLength={2000}
            placeholder={s.detailsPrompt}
            className={inputCls}
            value={f.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </Field>
      </div>
      {/* Honeypot: hidden from people and assistive tech. */}
      <input
        type="text"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
        value={f.website}
        onChange={(e) => set("website", e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {s.mode === "waitlist" ? "Join waitlist" : "Send request"}
        </button>
        <p className="text-[12px] text-ink/50">
          We'll only use these details to respond to this request.
        </p>
      </div>
    </form>
  );
}
