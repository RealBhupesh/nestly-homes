import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Plus, Users } from "lucide-react";
import { pageHead } from "@/lib/site";
import { createGroup, listMyGroups, type RentGroupSummary } from "@/lib/rent-groups.functions";
import { MAX_GROUP_MEMBERS } from "@/lib/rent-groups";

export const Route = createFileRoute("/_authenticated/dashboard/groups/")({
  head: () =>
    pageHead({
      title: "Rent groups",
      description: "House-hunt with friends: shortlist homes, vote and split the rent.",
      path: "/dashboard/groups",
    }),
  component: GroupsPage,
});

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

function GroupsPage() {
  const navigate = useNavigate();
  const fetchGroups = useServerFn(listMyGroups);
  const create = useServerFn(createGroup);
  const [state, setState] = useState<
    { unavailable: true } | { unavailable: false; groups: RentGroupSummary[] } | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [city, setCity] = useState("Pune");
  const [budget, setBudget] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setState(await fetchGroups());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load groups");
    }
  }, [fetchGroups]);
  useEffect(() => {
    load();
  }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const { id } = await create({
        data: {
          name: name.trim(),
          city: city.trim() || undefined,
          budgetTotal: budget ? Number(budget) : null,
        },
      });
      toast.success("Group created — invite your friends next");
      navigate({ to: "/dashboard/groups/$id", params: { id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the group");
    } finally {
      setCreating(false);
    }
  }

  const field =
    "mt-1 h-11 w-full rounded-xl border border-ink/10 bg-background px-3 text-[14px] text-ink outline-none focus:border-ink/40";

  return (
    <div className="mx-auto max-w-[980px] px-4 py-8 sm:px-6 lg:py-12">
      <header className="mb-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink/45">
          Search together
        </p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Rent groups
        </h1>
        <p className="mt-2 max-w-lg text-[14px] text-ink/60">
          Up to {MAX_GROUP_MEMBERS} people. Shortlist homes, vote on them, work out who pays what,
          and message owners as a group.
        </p>
      </header>

      {error ? (
        <p className="rounded-2xl border border-ink/10 p-6 text-center text-[13.5px] text-ink/65">
          {error}{" "}
          <button type="button" onClick={load} className="font-medium text-ink underline">
            Retry
          </button>
        </p>
      ) : !state ? (
        <div className="flex h-40 items-center justify-center text-ink/40">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : state.unavailable ? (
        <div className="rounded-2xl border border-dashed border-ink/12 p-8 text-center">
          <p className="font-display text-lg font-semibold text-ink">Rent groups are coming soon</p>
          <p className="mt-1 text-[13.5px] text-ink/60">We're switching this feature on.</p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section>
            <h2 className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-ink/45">
              Your groups ({state.groups.length})
            </h2>
            {state.groups.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-ink/12 p-6 text-center text-[13.5px] text-ink/55">
                No groups yet. Create one and share the invite link with your flatmates.
              </p>
            ) : (
              <ul className="space-y-3">
                {state.groups.map((g) => (
                  <li key={g.id}>
                    <Link
                      to="/dashboard/groups/$id"
                      params={{ id: g.id }}
                      className="flex items-center gap-4 rounded-2xl border border-ink/[0.08] bg-card p-4 transition hover:border-ink/20"
                    >
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ink/[0.06] text-ink/70">
                        <Users className="h-5 w-5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14.5px] font-semibold text-ink">{g.name}</p>
                        <p className="text-[12.5px] text-ink/55">
                          {g.member_count} of {MAX_GROUP_MEMBERS} people · {g.shortlist_count}{" "}
                          shortlisted
                          {g.city ? ` · ${g.city}` : ""}
                          {g.budget_total ? ` · ₹${inr.format(g.budget_total)}/mo budget` : ""}
                        </p>
                      </div>
                      {g.role === "owner" && (
                        <span className="rounded-full bg-ink/[0.06] px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink/60">
                          Leader
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <form
            onSubmit={submit}
            className="h-fit space-y-4 rounded-2xl border border-ink/[0.08] bg-card p-5"
          >
            <h2 className="text-[14px] font-semibold text-ink">New group</h2>
            <label className="block">
              <span className="text-[12px] font-semibold uppercase tracking-wider text-ink/45">
                Name
              </span>
              <input
                required
                maxLength={80}
                value={name}
                placeholder="e.g. Baner 3BHK hunt"
                onChange={(e) => setName(e.target.value)}
                className={field}
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-semibold uppercase tracking-wider text-ink/45">
                City
              </span>
              <input
                maxLength={80}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className={field}
              />
            </label>
            <label className="block">
              <span className="text-[12px] font-semibold uppercase tracking-wider text-ink/45">
                Total monthly budget (₹, optional)
              </span>
              <input
                inputMode="numeric"
                value={budget}
                onChange={(e) => setBudget(e.target.value.replace(/\D/g, ""))}
                className={field}
              />
            </label>
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-ink text-[13.5px] font-semibold text-background hover:brightness-110 disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}{" "}
              Create group
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
