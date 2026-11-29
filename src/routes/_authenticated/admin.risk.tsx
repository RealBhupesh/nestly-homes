import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, ShieldAlert } from "lucide-react";
import {
  listRiskFlags,
  unpublishFlaggedListing,
  updateRiskFlag,
  type AdminRiskFlag,
  type RiskStatus,
} from "@/lib/risk.functions";
import { pageHead } from "@/lib/site";

export const Route = createFileRoute("/_authenticated/admin/risk")({
  component: AdminRisk,
  head: () =>
    pageHead({
      title: "Risk flags",
      description: "Review automatic scam signals on listings and messages.",
      path: "/admin/risk",
    }),
});

type Filter = RiskStatus | "all";

const STATUS_STYLE: Record<RiskStatus, string> = {
  open: "bg-coral/15 text-coral",
  reviewed: "bg-amber-100 text-amber-800",
  actioned: "bg-teal/15 text-teal",
  dismissed: "bg-muted text-ink/60",
};

function scoreStyle(score: number) {
  if (score >= 70) return "bg-coral text-background";
  if (score >= 40) return "bg-amber-200 text-amber-900";
  return "bg-muted text-ink";
}

function AdminRisk() {
  const list = useServerFn(listRiskFlags);
  const update = useServerFn(updateRiskFlag);
  const unpublish = useServerFn(unpublishFlaggedListing);
  const [filter, setFilter] = useState<Filter>("open");
  const [rows, setRows] = useState<AdminRiskFlag[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  async function load(f: Filter) {
    setRows(null);
    try {
      const res = await list({ data: { status: f } });
      setAvailable(res.available);
      setRows(res.flags);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load risk flags");
      setRows([]);
    }
  }

  useEffect(() => {
    void load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  function patchRow(id: string, patch: Partial<AdminRiskFlag>) {
    setRows((prev) =>
      (prev ?? [])
        .map((x) => (x.id === id ? { ...x, ...patch } : x))
        .filter((x) => filter === "all" || x.status === filter),
    );
  }

  async function setStatus(f: AdminRiskFlag, status: RiskStatus) {
    setBusyId(f.id);
    try {
      await update({ data: { id: f.id, status } });
      patchRow(f.id, { status });
      toast.success(`Marked ${status}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function saveNote(f: AdminRiskFlag) {
    const note = (notes[f.id] ?? f.note ?? "").trim();
    setBusyId(f.id);
    try {
      await update({ data: { id: f.id, note } });
      setRows((prev) => (prev ?? []).map((x) => (x.id === f.id ? { ...x, note } : x)));
      toast.success("Note saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save note");
    } finally {
      setBusyId(null);
    }
  }

  async function doUnpublish(f: AdminRiskFlag) {
    if (!f.listing_id) return;
    if (!confirm("Unpublish this listing (moves it back to draft)?")) return;
    setBusyId(f.id);
    try {
      await unpublish({ data: { flagId: f.id, listingId: f.listing_id } });
      patchRow(f.id, { status: "actioned", listing_status: "draft" });
      toast.success("Listing unpublished");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not unpublish");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-[0.2em] text-ink/45">Trust & safety</p>
          <h1 className="mt-1 text-2xl font-medium tracking-tight text-ink sm:text-3xl">
            Risk flags
          </h1>
          <p className="mt-1 text-[13px] text-ink/55">
            Automatic scam signals on listings and messages. Signals are heuristics — review before
            acting.
          </p>
        </div>
        <div className="-mx-1 flex items-center gap-1 overflow-x-auto rounded-full border border-border/70 bg-background p-1 text-[12px] scrollbar-hide sm:mx-0">
          {(["open", "reviewed", "actioned", "dismissed", "all"] as const).map((f) => (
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

      {!available && (
        <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-sm text-ink/60">
          The <code>risk_flags</code> table isn't in this database yet. Apply the latest migrations
          to enable scam detection.
        </p>
      )}

      {rows === null && <p className="text-sm text-ink/50">Loading…</p>}
      {available && rows?.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border/70 p-8 text-center text-sm text-ink/50">
          <ShieldAlert className="mx-auto mb-2 h-5 w-5 text-ink/30" />
          No {filter === "all" ? "" : filter} flags.
        </div>
      )}

      <ul className="grid gap-3">
        {rows?.map((f) => (
          <li key={f.id} className="rounded-2xl border border-border/70 bg-card p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink/60">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular ${scoreStyle(f.score)}`}
                    title="Risk score (0–100)"
                  >
                    {f.score}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${STATUS_STYLE[f.status] ?? "bg-muted"}`}
                  >
                    {f.status}
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold capitalize text-ink">
                    {f.target_type}
                  </span>
                  <span>{new Date(f.created_at).toLocaleString("en-IN")}</span>
                  <span>·</span>
                  <span>{f.source === "db_trigger" ? "listing check" : "app"}</span>
                </div>
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13.5px] text-ink">
                  {f.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                {f.target_label && (
                  <p className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-xl bg-muted/60 p-2 text-[12.5px] text-ink/75">
                    {f.target_label}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
                  {f.listing_id && (
                    <Link
                      to="/listing/$id"
                      params={{ id: f.listing_id }}
                      target="_blank"
                      className="font-medium text-primary hover:underline"
                    >
                      View listing{f.listing_status ? ` (${f.listing_status})` : ""} →
                    </Link>
                  )}
                  {f.user_id && (
                    <Link
                      to={"/admin/users/$userId" as never}
                      params={{ userId: f.user_id } as never}
                      className="font-medium text-primary hover:underline"
                    >
                      User: {f.user_name || f.user_id.slice(0, 8)} →
                    </Link>
                  )}
                </div>
                <div className="mt-3 flex gap-2">
                  <label htmlFor={`note-${f.id}`} className="sr-only">
                    Moderator note
                  </label>
                  <input
                    id={`note-${f.id}`}
                    value={notes[f.id] ?? f.note ?? ""}
                    onChange={(e) =>
                      setNotes((n) => ({ ...n, [f.id]: e.target.value.slice(0, 1000) }))
                    }
                    placeholder="Add a note for other moderators"
                    className="h-9 min-w-0 flex-1 rounded-full border border-border/70 bg-background px-3 text-[12.5px]"
                  />
                  <button
                    type="button"
                    disabled={busyId === f.id}
                    onClick={() => saveNote(f)}
                    className="shrink-0 rounded-full border border-border/70 px-3 text-[12px] font-medium hover:bg-muted"
                  >
                    Save note
                  </button>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                {busyId === f.id && <Loader2 className="h-4 w-4 animate-spin text-ink/50" />}
                {f.listing_id && f.listing_status === "published" && (
                  <button
                    type="button"
                    disabled={busyId === f.id}
                    onClick={() => doUnpublish(f)}
                    className="rounded-full bg-coral px-3 py-1.5 text-[12px] font-semibold text-background hover:brightness-110"
                  >
                    Unpublish listing
                  </button>
                )}
                {f.status !== "reviewed" && (
                  <button
                    type="button"
                    disabled={busyId === f.id}
                    onClick={() => setStatus(f, "reviewed")}
                    className="rounded-full border border-border/70 px-3 py-1.5 text-[12px] font-medium hover:bg-muted"
                  >
                    Mark reviewed
                  </button>
                )}
                {f.status !== "dismissed" && (
                  <button
                    type="button"
                    disabled={busyId === f.id}
                    onClick={() => setStatus(f, "dismissed")}
                    className="rounded-full border border-border/70 px-3 py-1.5 text-[12px] font-medium text-ink/70 hover:bg-muted"
                  >
                    Dismiss
                  </button>
                )}
                {f.status !== "open" && (
                  <button
                    type="button"
                    disabled={busyId === f.id}
                    onClick={() => setStatus(f, "open")}
                    className="rounded-full px-3 py-1.5 text-[12px] font-medium text-ink/60 hover:text-ink"
                  >
                    Reopen
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
