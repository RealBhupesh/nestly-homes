import { createFileRoute, Link } from "@tanstack/react-router";
import { getAreaIndex, type AreaIndexResult } from "@/lib/areas.functions";
import { CITIES, NEAR_KIND_LABEL, launchedCities, type NearKind } from "@/lib/cities";
import { absoluteUrl, pageHead } from "@/lib/site";
import { AreaShell, Eyebrow, jsonLdScript } from "@/components/nestly/AreaGuide";

export const Route = createFileRoute("/neighborhoods/")({
  loader: async (): Promise<AreaIndexResult> => {
    try {
      return await getAreaIndex();
    } catch {
      return { failed: true, cities: [] };
    }
  },
  staleTime: 5 * 60_000,
  head: () => {
    const base = pageHead({
      title: "Pune neighbourhood guides",
      description:
        "Area guides for Pune: live listing counts, typical asking rents from real listings, metro stations, colleges and IT parks nearby. Direct from owners, no brokerage.",
      path: "/neighborhoods",
    });
    const items = launchedCities().flatMap((c) => c.neighbourhoods);
    return {
      ...base,
      scripts: [
        jsonLdScript({
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: "Neighbourhood guides",
          itemListElement: items.map((a, i) => ({
            "@type": "ListItem",
            position: i + 1,
            url: absoluteUrl(`/neighborhoods/${a.slug}`),
            name: a.name,
          })),
        }),
      ],
    };
  },
  component: NeighbourhoodIndex,
});

function NeighbourhoodIndex() {
  const data = Route.useLoaderData();
  const upcoming = CITIES.filter((c) => !c.launched);

  return (
    <AreaShell>
      <Eyebrow>Area guides</Eyebrow>
      <h1 className="mt-2 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">
        Find your neighbourhood
      </h1>
      <p className="mt-3 max-w-2xl text-[15px] text-ink/65">
        What each area is like, which metro stations and campuses are close, and what owners on
        Nestly are actually asking. Counts and prices come from live listings only.
      </p>
      {data.failed && (
        <p className="mt-4 rounded-xl border border-dashed border-border p-3 text-[13px] text-ink/60">
          Live listing counts couldn't be loaded right now. The guides below still work.
        </p>
      )}

      {launchedCities().map((city) => {
        const stats = data.cities.find((c) => c.slug === city.slug);
        const kinds = (["college", "office", "transit"] as NearKind[]).filter((k) =>
          city.near.some((n) => n.kind === k),
        );
        return (
          <section key={city.slug} className="mt-12" aria-labelledby={`city-${city.slug}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`city-${city.slug}`} className="text-2xl font-semibold tracking-tight">
                {city.name}
              </h2>
              {stats && !data.failed && (
                <span className="text-[13px] text-ink/55">
                  {stats.total === 0
                    ? "No live listings yet"
                    : `${stats.total} live listing${stats.total === 1 ? "" : "s"}`}
                </span>
              )}
            </div>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {city.neighbourhoods.map((a) => {
                const n = stats?.counts[a.slug] ?? 0;
                return (
                  <li key={a.slug}>
                    <Link
                      to="/neighborhoods/$slug"
                      params={{ slug: a.slug }}
                      className="flex h-full flex-col rounded-2xl border border-border bg-card p-4 shadow-tactile transition hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[15px] font-semibold text-ink">{a.name}</span>
                        {!data.failed && (
                          <span className="tabular shrink-0 text-[12px] text-ink/50">
                            {n === 0 ? "No listings yet" : `${n} listing${n === 1 ? "" : "s"}`}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-snug text-ink/60">
                        {a.description}
                      </p>
                      {a.metro.length > 0 && (
                        <span className="mt-2 inline-flex w-fit rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-semibold text-ink/70">
                          Metro nearby
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>

            {kinds.length > 0 && (
              <div className="mt-10">
                <h3 className="text-lg font-semibold tracking-tight">
                  Homes near campuses and offices
                </h3>
                <div className="mt-4 grid gap-6 sm:grid-cols-3">
                  {kinds.map((k) => (
                    <div key={k}>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink/50">
                        {NEAR_KIND_LABEL[k]}
                      </div>
                      <ul className="mt-2 grid gap-1">
                        {city.near
                          .filter((n) => n.kind === k)
                          .map((n) => (
                            <li key={n.slug}>
                              <Link
                                to="/near/$slug"
                                params={{ slug: n.slug }}
                                className="text-[13.5px] text-ink/80 underline-offset-2 hover:text-ink hover:underline"
                              >
                                Near {n.shortName}
                              </Link>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        );
      })}

      {upcoming.length > 0 && (
        <section className="mt-16 rounded-3xl border border-dashed border-border p-6">
          <h2 className="text-lg font-semibold tracking-tight">Coming later</h2>
          <p className="mt-1 text-[13px] text-ink/60">
            Nestly is live in Pune today. We plan to open these cities later; there are no guides
            for them yet.
          </p>
          <ul className="mt-4 flex flex-wrap gap-2">
            {upcoming.map((c) => (
              <li
                key={c.slug}
                className="rounded-full border border-border bg-card px-3 py-1 text-[12.5px] text-ink/70"
              >
                {c.name}
              </li>
            ))}
          </ul>
        </section>
      )}
    </AreaShell>
  );
}
