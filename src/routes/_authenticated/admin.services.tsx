import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Wrench } from "lucide-react";
import {
  listServiceRequestsAdmin,
  updateServiceRequestAdmin,
  type ServiceRequestRow,
} from "@/lib/services.functions";
import {
  SERVICES,
  SERVICE_REQUEST_STATUSES,
  getService,
  type ServiceId,
  type ServiceRequestStatus,
} from "@/lib/services-catalog";
import { fmtDate, fmtDateTime } from "@/components/money/MoneyUI";

export const Route = createFileRoute("/_authenticated/admin/services")({
  component: AdminServices,
});

type StatusFilter = ServiceRequestStatus | "all";

const STATUS_STYLE: Record<ServiceRequestStatus, string> = {
  new: "bg-coral/15 text-coral",
  contacted: "bg-amber-100 text-amber-800",
  fulfilled: "bg-teal/15 text-teal",
  cancelled: "bg-muted text-ink/60",
};

function AdminServices() {
  const list = useServerFn(listServiceRequestsAdmin);
  const update = useServerFn(updateServiceRequestAdmin);
  const [status, setStatus] = useState<StatusFilter>("new");
  const [service, setService] = useState<ServiceId | "all">("all");
  const [rows, setRows] = useState<ServiceRequestRow[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setRows(null);
    try {
      const res = await list({ data: { status, service } });
      setAvailable(!res.unavailable);
      setRows(res.rows);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load requests");
      setRows([]);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, service]);

  async function patch(
    r: ServiceRequestRow,
    p: { status?: ServiceRequestStatus; adminNote?: string | null },
  ) {
    setBusyId(r.id);
    try {
      await update({ data: { id: r.id, ...p } });
      setRows((prev) =>
        (prev ?? [])
          .map((x) =>
            x.id === r.id
              ? {
                  ...x,
                  ...(p.status ? { status: p.status } : {}),
                  ...(p.adminNote !== undefined ? { admin_note: p.adminNote } : {}),
                }
              : x,
          )
          .filter((x) => status === "all" || x.status === status),
      );
      toast.success("Updated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-ink/45">Leads</p>
          <h1 className="mt-1 text-2xl font-medium tracking-tight text-ink sm:text-3xl">
            Service requests
          </h1>
          <p className="mt-1 text-[13px] text-ink/55">
            Movers, cleaning, rentals, agreements, verification help and the deposit-protection
            waitlist.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Service"
            value={service}
            onChange={(e) => setService(e.target.value as ServiceId | "all")}
            className="rounded-full border border-border/70 bg-background px-3 py-1.5 text-[12px] text-ink"
          >
            <option value="all">All services</option>
            {SERVICES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 overflow-x-auto rounded-full border border-border/70 bg-background p-1 text-[12px]">
            {([...SERVICE_REQUEST_STATUSES, "all"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setStatus(f)}
                className={`shrink-0 rounded-full px-3 py-1 capitalize ${status === f ? "bg-ink text-cream" : "text-ink/70 hover:text-ink"}`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </header>

      {!available && (
        <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-ink/60">
          The <code>service_requests</code> table isn't in this database yet. Apply the latest
          migrations to enable service requests.
        </p>
      )}
      {rows === null && <p className="text-sm text-ink/50">Loading…</p>}
      {available && rows?.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border/70 p-8 text-center text-sm text-ink/50">
          <Wrench className="mx-auto mb-2 h-5 w-5 text-ink/30" />
          No {status === "all" ? "" : status} requests.
        </div>
      )}

      <ul className="grid gap-3">
        {rows?.map((r) => (
          <li key={r.id} className="rounded-2xl border border-border/70 bg-card p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink/60">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${STATUS_STYLE[r.status]}`}
                  >
                    {r.status}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-ink">
                    {getService(r.service)?.title ?? r.service}
                  </span>
                  <span>{fmtDateTime(r.created_at)}</span>
                </div>
                <p className="text-[14px] text-ink">
                  {r.city}
                  {r.area ? ` · ${r.area}` : ""}
                  {r.preferred_date ? ` · preferred ${fmtDate(r.preferred_date)}` : ""}
                </p>
                <p className="text-[13px] text-ink/70">
                  {r.contact_phone && (
                    <a
                      href={`tel:${r.contact_phone}`}
                      className="mr-3 underline-offset-2 hover:underline"
                    >
                      {r.contact_phone}
                    </a>
                  )}
                  {r.contact_email && (
                    <a
                      href={`mailto:${r.contact_email}`}
                      className="underline-offset-2 hover:underline"
                    >
                      {r.contact_email}
                    </a>
                  )}
                </p>
                {r.details?.notes && (
                  <p className="whitespace-pre-wrap text-[13px] text-ink/75">{r.details.notes}</p>
                )}
                <NoteEditor
                  initial={r.admin_note ?? ""}
                  disabled={busyId === r.id}
                  onSave={(v) => patch(r, { adminNote: v || null })}
                />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {busyId === r.id && <Loader2 className="h-4 w-4 animate-spin text-ink/50" />}
                <select
                  value={r.status}
                  disabled={busyId === r.id}
                  onChange={(e) => patch(r, { status: e.target.value as ServiceRequestStatus })}
                  aria-label="Request status"
                  className="rounded-full border border-border/70 bg-background px-3 py-1.5 text-[12px] capitalize text-ink"
                >
                  {SERVICE_REQUEST_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NoteEditor({
  initial,
  disabled,
  onSave,
}: {
  initial: string;
  disabled: boolean;
  onSave: (v: string) => void;
}) {
  const [v, setV] = useState(initial);
  return (
    <div className="flex items-center gap-2 pt-1">
      <input
        aria-label="Internal note"
        placeholder="Internal note"
        maxLength={2000}
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="w-full rounded-full border border-border/70 bg-background px-3 py-1.5 text-[12px] text-ink"
      />
      {v !== initial && (
        <button
          disabled={disabled}
          onClick={() => onSave(v.trim())}
          className="shrink-0 rounded-full bg-ink px-3 py-1.5 text-[12px] text-cream"
        >
          Save
        </button>
      )}
    </div>
  );
}
