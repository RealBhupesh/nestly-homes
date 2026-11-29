import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Users } from "lucide-react";
import { pageHead } from "@/lib/site";
import {
  acceptGroupInvite,
  previewGroupInvite,
  type InvitePreview,
} from "@/lib/rent-groups.functions";
import { MAX_GROUP_MEMBERS } from "@/lib/rent-groups";

// Lives under _authenticated, so signed-out visitors are sent to /auth with a
// redirect back here.
export const Route = createFileRoute("/_authenticated/join/$token")({
  head: () => ({
    ...pageHead({
      title: "Join a rent group",
      description: "You've been invited to search for a home together on Nestly.",
      path: "/join",
    }),
    meta: [
      ...pageHead({
        title: "Join a rent group",
        description: "You've been invited to search for a home together on Nestly.",
        path: "/join",
      }).meta,
      { name: "robots", content: "noindex" },
    ],
  }),
  component: JoinPage,
});

const MESSAGES: Record<string, string> = {
  expired: "This invite has expired. Ask the group for a new link.",
  used: "This invite link has already been used. Ask the group for a new one.",
  not_found: "This invite link isn't valid.",
  full: `This group already has ${MAX_GROUP_MEMBERS} people.`,
  wrong_email:
    "This invite was sent to a different email address. Sign in with that account to join.",
};

function JoinPage() {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const preview = useServerFn(previewGroupInvite);
  const accept = useServerFn(acceptGroupInvite);
  const [p, setP] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    preview({ data: { token } })
      .then(setP)
      .catch((e) => setError(e instanceof Error ? e.message : "This invite link isn't valid."));
  }, [token, preview]);

  async function join() {
    setJoining(true);
    setError(null);
    try {
      const r = await accept({ data: { token } });
      navigate({ to: "/dashboard/groups/$id", params: { id: r.groupId } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not join the group");
      setJoining(false);
    }
  }

  return (
    <div className="grid min-h-[70dvh] place-items-center px-4 py-12">
      <div className="w-full max-w-md rounded-3xl border border-ink/[0.08] bg-card p-6 text-center shadow-sm">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-ink/[0.06] text-ink/70">
          <Users className="h-6 w-6" aria-hidden />
        </span>
        {error ? (
          <>
            <p className="mt-4 text-[14px] text-ink/70">{error}</p>
            <Link
              to="/dashboard/groups"
              className="mt-4 inline-block text-[13px] font-medium text-ink underline"
            >
              Go to your groups
            </Link>
          </>
        ) : !p ? (
          <Loader2 className="mx-auto mt-6 h-5 w-5 animate-spin text-ink/40" />
        ) : p.unavailable ? (
          <p className="mt-4 text-[14px] text-ink/70">
            Rent groups are being switched on — check back soon.
          </p>
        ) : p.state === "member" ? (
          <>
            <h1 className="mt-4 font-display text-xl font-semibold text-ink">
              You're already in {p.groupName ?? "this group"}
            </h1>
            <button
              type="button"
              onClick={() => navigate({ to: "/dashboard/groups/$id", params: { id: p.groupId! } })}
              className="mt-5 h-11 w-full rounded-full bg-ink text-[13.5px] font-semibold text-background"
            >
              Open group
            </button>
          </>
        ) : p.state === "ok" ? (
          <>
            <h1 className="mt-4 font-display text-xl font-semibold text-ink">
              Join “{p.groupName}”
            </h1>
            <p className="mt-1 text-[13.5px] text-ink/60">
              {p.inviterName ? `${p.inviterName} invited you. ` : ""}
              {p.memberCount} of {MAX_GROUP_MEMBERS} people so far. Members can see your first name,
              your votes and the rent split.
            </p>
            <button
              type="button"
              disabled={joining}
              onClick={join}
              className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-ink text-[13.5px] font-semibold text-background hover:brightness-110 disabled:opacity-60"
            >
              {joining && <Loader2 className="h-4 w-4 animate-spin" />} Join group
            </button>
          </>
        ) : (
          <>
            <p className="mt-4 text-[14px] text-ink/70">{MESSAGES[p.state]}</p>
            <Link
              to="/dashboard/groups"
              className="mt-4 inline-block text-[13px] font-medium text-ink underline"
            >
              Go to your groups
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
