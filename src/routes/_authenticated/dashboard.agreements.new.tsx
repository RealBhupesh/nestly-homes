import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { z } from "zod";
import { pageHead } from "@/lib/site";
import { getAgreementPrefill } from "@/lib/agreements.functions";
import { defaultAgreement } from "@/lib/agreement-template";
import {
  AgreementEditor,
  type AgreementEditorInitial,
} from "@/components/nestly/agreements/AgreementEditor";

export const Route = createFileRoute("/_authenticated/dashboard/agreements/new")({
  validateSearch: z.object({ conversationId: z.string().uuid().optional() }),
  component: NewAgreement,
  head: () =>
    pageHead({
      title: "New rental agreement",
      description: "Create a Maharashtra leave and licence agreement draft.",
      path: "/dashboard/agreements/new",
    }),
});

function NewAgreement() {
  const { conversationId } = Route.useSearch();
  const prefill = useServerFn(getAgreementPrefill);
  const [initial, setInitial] = useState<AgreementEditorInitial | null>(null);

  useEffect(() => {
    const blank: AgreementEditorInitial = {
      title: "Leave and licence agreement",
      data: defaultAgreement(),
      status: "draft",
    };
    if (!conversationId) {
      setInitial(blank);
      return;
    }
    prefill({ data: { conversationId } })
      .then((r) =>
        setInitial(
          r
            ? { title: r.title, data: r.data, status: "draft", conversationId: r.conversationId }
            : blank,
        ),
      )
      .catch(() => setInitial(blank));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  if (!initial) {
    return <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-2xl bg-ink/[0.05]" />;
  }
  return (
    <div className="mx-auto max-w-3xl">
      <AgreementEditor initial={initial} />
    </div>
  );
}
