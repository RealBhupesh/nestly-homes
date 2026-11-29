import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FileText, Plus, Trash2 } from "lucide-react";
import { pageHead } from "@/lib/site";
import { deleteAgreement, listMyAgreements, type AgreementRow } from "@/lib/agreements.functions";
import { AgreementDisclaimer } from "@/components/nestly/agreements/AgreementDocument";
import { formatINR } from "@/lib/agreement-template";

export const Route = createFileRoute("/_authenticated/dashboard/agreements/")({
  component: AgreementsList,
  head: () =>
    pageHead({
      title: "Rental agreements",
      description: "Draft a Maharashtra leave and licence agreement and print it for registration.",
      path: "/dashboard/agreements",
    }),
});

function AgreementsList() {
  const list = useServerFn(listMyAgreements);
  const del = useServerFn(deleteAgreement);
  const [rows, setRows] = useState<AgreementRow[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    list()
      .then((r) => {
        if ("unavailable" in r) {
          setUnavailable(true);
          setRows([]);
        } else setRows(r.agreements);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Could not load agreements");
        setRows([]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function remove(a: AgreementRow) {
    if (!confirm(`Delete "${a.title}"?`)) return;
    try {
      await del({ data: { id: a.id } });
      setRows((r) => (r ?? []).filter((x) => x.id !== a.id));
      toast.success("Deleted");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete");
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-ink/45">Paperwork</p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink sm:text-3xl">
            Rental agreements
          </h1>
          <p className="mt-1 text-[13px] text-ink/60">
            Draft a leave and licence agreement, print it, then register it with IGR Maharashtra.
          </p>
        </div>
        {!unavailable && (
          <Link
            to={"/dashboard/agreements/new" as never}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-semibold text-background hover:brightness-110"
          >
            <Plus className="h-4 w-4" /> New agreement
          </Link>
        )}
      </header>

      <AgreementDisclaimer />

      {rows === null && (
        <div className="grid gap-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-ink/[0.05]" />
          ))}
        </div>
      )}
      {unavailable && (
        <p className="rounded-2xl border border-dashed border-ink/[0.12] p-6 text-center text-sm text-ink/60">
          The agreement generator is being switched on — check back soon.
        </p>
      )}
      {error && <p className="text-sm text-coral">{error}</p>}
      {rows && rows.length === 0 && !unavailable && !error && (
        <div className="rounded-2xl border border-dashed border-ink/[0.12] p-8 text-center">
          <FileText className="mx-auto mb-2 h-5 w-5 text-ink/30" />
          <p className="font-display text-lg font-semibold text-ink">No agreements yet</p>
          <p className="mt-1 text-sm text-ink/55">
            Start one here, or from a conversation with an owner or tenant.
          </p>
        </div>
      )}
      <ul className="grid gap-3">
        {rows?.map((a) => (
          <li
            key={a.id}
            className="flex items-center gap-3 rounded-2xl border border-ink/[0.08] bg-background p-4"
          >
            <Link
              to={"/dashboard/agreements/$agreementId" as never}
              params={{ agreementId: a.id } as never}
              className="min-w-0 flex-1"
            >
              <p className="truncate text-[14px] font-semibold text-ink">{a.title}</p>
              <p className="mt-0.5 text-[12px] text-ink/55">
                {a.status === "final" ? "Final" : "Draft"} · {a.data.licensor.name || "Licensor"} →{" "}
                {a.data.licensee.name || "Licensee"}
                {a.data.rent ? ` · ${formatINR(a.data.rent)}/mo` : ""} · updated{" "}
                {new Date(a.updated_at).toLocaleDateString("en-IN")}
              </p>
            </Link>
            <button
              type="button"
              onClick={() => remove(a)}
              aria-label={`Delete ${a.title}`}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-ink/10 text-ink/50 hover:text-ink"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-ink/50">
        Next step after signing:{" "}
        <Link
          to={"/dashboard/tenant-verification" as never}
          className="font-medium text-primary hover:underline"
        >
          tenant police verification →
        </Link>
      </p>
    </div>
  );
}
