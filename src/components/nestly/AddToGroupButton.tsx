import { useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, Loader2, Plus, Users } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/hooks/use-auth";
import { addToGroupShortlist, listGroupsForListing } from "@/lib/rent-groups.functions";

type Groups = Array<{ id: string; name: string; added: boolean }>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Add to group" popover for listing cards / the listing page. Lists the
 * user's rent groups and shortlists the listing in one tap. Signed-out users
 * are sent to sign in. Renders nothing for non-database (seed) listing ids.
 */
export function AddToGroupButton({
  listingId,
  variant = "button",
  className = "",
}: {
  listingId: string;
  /** "button" = pill with label; "icon" = round icon button for cards. */
  variant?: "button" | "icon";
  className?: string;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const href = useRouterState({ select: (s) => s.location.href });
  const fetchGroups = useServerFn(listGroupsForListing);
  const add = useServerFn(addToGroupShortlist);
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<Groups | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  if (!UUID_RE.test(listingId)) return null;

  async function onOpenChange(next: boolean) {
    if (next && !user) {
      navigate({ to: "/auth", search: { redirect: href } });
      return;
    }
    setOpen(next);
    if (next) {
      setGroups(null);
      try {
        const r = await fetchGroups({ data: { listingId } });
        if (r.unavailable) setUnavailable(true);
        else setGroups(r.groups);
      } catch {
        setGroups([]);
      }
    }
  }

  async function addTo(groupId: string) {
    setBusy(groupId);
    try {
      await add({ data: { groupId, listingId } });
      setGroups((g) => g?.map((x) => (x.id === groupId ? { ...x, added: true } : x)) ?? g);
      toast.success("Added to the group shortlist");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not add");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {variant === "icon" ? (
          <button
            type="button"
            aria-label="Add to rent group"
            onClick={(e) => e.stopPropagation()}
            className={`grid h-9 w-9 place-items-center rounded-full bg-background/90 text-ink shadow-sm backdrop-blur hover:bg-background ${className}`}
          >
            <Users className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            className={`inline-flex h-10 items-center gap-1.5 rounded-full border border-ink/12 bg-background px-4 text-[13px] font-medium text-ink hover:bg-ink/[0.04] ${className}`}
          >
            <Users className="h-4 w-4" /> Add to group
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2" onClick={(e) => e.stopPropagation()}>
        <p className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wider text-ink/45">
          Add to a rent group
        </p>
        {unavailable ? (
          <p className="px-2 py-2 text-[12.5px] text-ink/60">Rent groups are coming soon.</p>
        ) : groups === null ? (
          <div className="flex h-12 items-center justify-center text-ink/40">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <ul>
            {groups.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  disabled={g.added || busy === g.id}
                  onClick={() => addTo(g.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] text-ink hover:bg-ink/[0.04] disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <span className="min-w-0 flex-1 truncate">{g.name}</span>
                  {busy === g.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : g.added ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" aria-label="Added" />
                  ) : (
                    <Plus className="h-3.5 w-3.5 text-ink/50" />
                  )}
                </button>
              </li>
            ))}
            {groups.length === 0 && (
              <li className="px-2 py-1 text-[12.5px] text-ink/60">You're not in any groups yet.</li>
            )}
            <li className="mt-1 border-t border-ink/[0.06] pt-1">
              <button
                type="button"
                onClick={() => navigate({ to: "/dashboard/groups" })}
                className="w-full rounded-lg px-2 py-2 text-left text-[12.5px] font-medium text-ink/70 hover:bg-ink/[0.04]"
              >
                Create or manage groups →
              </button>
            </li>
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
