import type { ReactNode } from "react";

// Small shared building blocks for the MONEY pages (boost, rent, services).

export function PageHeader({
  eyebrow,
  title,
  intro,
  actions,
}: {
  eyebrow: string;
  title: string;
  intro?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 border-b border-border/70 pb-6 sm:flex-row sm:items-end sm:justify-between sm:pb-8">
      <div className="min-w-0">
        <p className="text-[11px] tracking-wide text-ink/50">{eyebrow}</p>
        <h1 className="mt-2 text-2xl font-medium tracking-tight text-ink sm:text-4xl">{title}</h1>
        {intro && <div className="mt-2 max-w-xl text-[13px] text-ink/55">{intro}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function ComingSoon({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
      <p className="text-base text-ink">{title}</p>
      <div className="mx-auto mt-1 max-w-md text-sm text-ink/55">
        {children ?? "This feature is being switched on — check back soon."}
      </div>
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[12px] font-medium text-ink/70">
        {label}
      </label>
      {children}
      {hint && <p className="text-[11.5px] leading-snug text-ink/50">{hint}</p>}
    </div>
  );
}

export const inputCls =
  "w-full rounded-xl border border-border/80 bg-background px-3 py-2 text-[14px] text-ink outline-none transition focus:border-ink/40 focus-visible:ring-2 focus-visible:ring-ink/10 disabled:opacity-60";

export const primaryBtn =
  "inline-flex items-center justify-center gap-2 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-background transition hover:bg-ink/85 disabled:cursor-not-allowed disabled:opacity-50";

export const secondaryBtn =
  "inline-flex items-center justify-center gap-2 rounded-full border border-border/80 bg-background px-4 py-2 text-[13px] font-medium text-ink transition hover:border-ink/30 disabled:cursor-not-allowed disabled:opacity-50";

export function StatusPill({
  tone,
  children,
}: {
  tone: "ok" | "warn" | "bad" | "muted";
  children: ReactNode;
}) {
  const cls =
    tone === "ok"
      ? "bg-teal/15 text-teal"
      : tone === "warn"
        ? "bg-amber-100 text-amber-800"
        : tone === "bad"
          ? "bg-coral/15 text-coral"
          : "bg-muted text-ink/60";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}
    >
      {children}
    </span>
  );
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
