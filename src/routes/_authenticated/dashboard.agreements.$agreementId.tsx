import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { pageHead } from "@/lib/site";
import { getAgreement, type AgreementRow } from "@/lib/agreements.functions";
import { AgreementEditor } from "@/components/nestly/agreements/AgreementEditor";

export const Route = createFileRoute("/_authenticated/dashboard/agreements/$agreementId")({
  component: EditAgreement,
  head: () =>
    pageHead({
      title: "Rental agreement",
      description: "Edit, print and register your leave and licence agreement.",
      path: "/dashboard/agreements",
    }),
});

function EditAgreement() {
  const { agreementId } = Route.useParams();
  const get = useServerFn(getAgreement);
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "missing" | "unavailable" | "error" }
    | { kind: "ok"; row: AgreementRow }
  >({ kind: "loading" });

  useEffect(() => {
    setState({ kind: "loading" });
    get({ data: { id: agreementId } })
      .then((r) => {
        if ("unavailable" in r) setState({ kind: "unavailable" });
        else if (!r.agreement) setState({ kind: "missing" });
        else setState({ kind: "ok", row: r.agreement });
      })
      .catch(() => setState({ kind: "error" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agreementId]);

  if (state.kind === "loading") {
    return <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-2xl bg-ink/[0.05]" />;
  }
  if (state.kind !== "ok") {
    const msg =
      state.kind === "unavailable"
        ? "The agreement generator is being switched on — check back soon."
        : state.kind === "missing"
          ? "This agreement doesn't exist or you don't have access to it."
          : "Could not load this agreement. Please try again.";
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-dashed border-ink/[0.12] p-8 text-center text-sm text-ink/60">
        {msg}
        <div className="mt-3">
          <Link
            to={"/dashboard/agreements" as never}
            className="font-medium text-primary hover:underline"
          >
            ← All agreements
          </Link>
        </div>
      </div>
    );
  }
  const a = state.row;
  return (
    <div className="mx-auto max-w-3xl">
      <AgreementEditor
        key={a.id}
        initial={{ id: a.id, title: a.title, data: a.data, status: a.status }}
      />
    </div>
  );
}
