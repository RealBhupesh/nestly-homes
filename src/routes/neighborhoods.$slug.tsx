import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { getNeighbourhoodPage } from "@/lib/areas.functions";
import {
  getMetroStation,
  getNeighbourhood,
  nearbyNeighbourhoods,
  type City,
  type Neighbourhood,
} from "@/lib/cities";
import { commuteMinutes, formatCommute, haversineKm, nearestMetro } from "@/lib/commute";
import { formatMoney } from "@/lib/listings-data";
import { absoluteUrl, pageHead, SITE_NAME } from "@/lib/site";
import { ListingCard } from "@/components/nestly/ListingCard";
import {
  AreaMap,
  AreaShell,
  Eyebrow,
  ListYourPlaceCta,
  SegmentTable,
  StatTile,
  jsonLdScript,
} from "@/components/nestly/AreaGuide";

export const Route = createFileRoute("/neighborhoods/$slug")({
  loader: async ({ params }) => {
    const found = getNeighbourhood(params.slug);
    if (!found || !found.city.launched) throw notFound();
    let page = null;
    try {
      page = await getNeighbourhoodPage({ data: { slug: params.slug } });
    } catch {
      page = null;
    }
    return { slug: params.slug, page };
  },
  staleTime: 5 * 60_000,
  head: ({ params, loaderData }) => {
    const found = getNeighbourhood(params.slug);
    if (!found)
      return {
        meta: [{ title: `Area not found · ${SITE_NAME}` }, { name: "robots", content: "noindex" }],
      };
    const { city, area } = found;
    const total = loaderData?.page?.total ?? 0;
    const path = `/neighborhoods/${area.slug}`;
    const base = pageHead({
      title: `Rooms & flats in ${area.name}, ${city.name} — area guide`,
      description: `${area.name}, ${city.name}: ${area.description.split(". ")[0]}. ${
        total > 0
          ? `${total} live listing${total === 1 ? "" : "s"} direct from owners`
          : "Area guide"
      }, metro stations and landmarks nearby. No brokerage.`,
      path,
    });
    const listings = loaderData?.page?.listings ?? [];
    return {
      ...base,
      scripts: [
        jsonLdScript({
          "@context": "https://schema.org",
          "@type": "Place",
          name: `${area.name}, ${city.name}`,
          description: area.description,
          url: absoluteUrl(path),
          geo: { "@type": "GeoCoordinates", latitude: area.lat, longitude: area.lng },
          address: {
            "@type": "PostalAddress",
            addressLocality: area.name,
            addressRegion: city.state,
            addressCountry: "IN",
          },
          containedInPlace: { "@type": "City", name: city.name },
        }),
        jsonLdScript({
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Listings in ${area.name}`,
          numberOfItems: listings.length,
          itemListElement: listings.map((l, i) => ({
            "@type": "ListItem",
            position: i + 1,
            url: absoluteUrl(`/listing/${l.id}`),
            name: l.title,
          })),
        }),
      ],
    };
  },
  notFoundComponent: () => (
    <AreaShell>
      <div className="mx-auto max-w-xl pt-8 text-center">
        <h1 className="text-3xl font-semibold text-ink">We don't have a guide for that area</h1>
        <Link
          to="/neighborhoods"
          className="mt-6 inline-flex rounded-full bg-ink px-4 py-2 text-sm font-semibold text-cream"
        >
          See all neighbourhoods
        </Link>
      </div>
    </AreaShell>
  ),
  component: NeighbourhoodPage,
});

function MetroList({ city, area }: { city: City; area: Neighbourhood }) {
  const listed = area.metro.map(getMetroStation).filter((s) => s != null);
  const nearest =
    listed.length === 0
      ? nearestMetro(area.lat, area.lng, { citySlug: city.slug, maxKm: 8 })[0]
      : null;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-ink">Metro</h2>
      {listed.length > 0 ? (
        <ul className="mt-3 grid gap-2">
          {listed.map((s) => {
            const d = haversineKm(area, s);
            return (
              <li key={s.id} className="flex items-start justify-between gap-3 text-[13px]">
                <div className="min-w-0">
                  <div className="font-medium text-ink">{s.name}</div>
                  <div className="text-[11.5px] text-ink/50">{s.lines.join(" · ")}</div>
                </div>
                <span className="tabular shrink-0 text-[12px] text-ink/55">
                  ~{d.toFixed(1)} km from centre
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-1.5 text-[13px] text-ink/60">
          No metro station in {area.name} today.
          {nearest
            ? ` The closest is ${nearest.station.name}, roughly ${nearest.distanceKm.toFixed(1)} km from the area centre.`
            : ""}
        </p>
      )}
      {city.metroNote && (
        <p className="mt-3 text-[11px] leading-snug text-ink/45">{city.metroNote}</p>
      )}
    </div>
  );
}

function NeighbourhoodPage() {
  const { slug, page } = Route.useLoaderData();
  const { city, area } = getNeighbourhood(slug)!;
  const nearby = nearbyNeighbourhoods(area, 6);
  const nearDests = city.near
    .map((d) => ({ d, km: haversineKm(area, d) }))
    .filter((x) => x.km <= 6)
    .sort((a, b) => a.km - b.km)
    .slice(0, 5);
  const total = page?.total ?? 0;
  const failed = !page || page.failed;

  return (
    <AreaShell>
      <nav aria-label="Breadcrumb" className="text-[12.5px] text-ink/50">
        <Link to="/neighborhoods" className="hover:text-ink">
          Neighbourhoods
        </Link>
        <span className="mx-1.5">/</span>
        <span>{city.name}</span>
      </nav>
      <div className="mt-3">
        <Eyebrow>Area guide · {city.name}</Eyebrow>
        <h1 className="mt-2 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">
          {area.name}
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink/70">{area.description}</p>
      </div>

      {failed ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-3 text-[13px] text-ink/60">
          Live listing numbers couldn't be loaded right now. Try again in a moment.
        </p>
      ) : (
        <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label="Live listings" value={total} hint="published on Nestly" />
          <StatTile label="For rent" value={page.rentCount} />
          <StatTile
            label="Rent range"
            value={
              page.rentRange
                ? page.rentRange.min === page.rentRange.max
                  ? formatMoney(page.rentRange.min)
                  : `${formatMoney(page.rentRange.min)}–${formatMoney(page.rentRange.max)}`
                : "—"
            }
            hint={page.rentRange ? "per month, asking" : "no rentals listed yet"}
          />
          <StatTile label="For sale" value={page.saleCount} />
        </div>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <AreaMap
          listings={page?.listings ?? []}
          centre={area}
          radiusKm={area.radiusKm}
          label={area.name}
        />
        <div className="grid content-start gap-4">
          <MetroList city={city} area={area} />
          {area.landmarks.length > 0 && (
            <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-ink">Landmarks</h2>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {area.landmarks.map((l) => (
                  <li key={l} className="rounded-full bg-muted px-2.5 py-1 text-[12px] text-ink/75">
                    {l}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {!failed && page.segments.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xl font-semibold tracking-tight">What owners are asking</h2>
          <div className="mt-4">
            <SegmentTable
              segments={page.segments}
              caption={`Asking prices from ${total} live listing${total === 1 ? "" : "s"} in ${area.name}`}
            />
          </div>
        </section>
      )}

      <section className="mt-10">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-semibold tracking-tight">Homes in {area.name}</h2>
          {total > 0 && (
            <Link
              to="/search"
              search={{
                mode: "rent",
                lat: area.lat,
                lng: area.lng,
                radius: area.radiusKm,
                label: area.name,
              }}
              className="text-[13px] font-medium text-primary hover:underline"
            >
              See all in search
            </Link>
          )}
        </div>
        {page && page.listings.length > 0 ? (
          <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {page.listings.map((l) => (
              <li key={l.id}>
                <ListingCard listing={l} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded-2xl border border-dashed border-border bg-card p-6 text-[14px] text-ink/60">
            No homes are listed in {area.name} right now. New listings appear here as soon as owners
            publish them.
          </p>
        )}
      </section>

      {nearDests.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold tracking-tight">Campuses and offices nearby</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {nearDests.map(({ d, km }) => (
              <li key={d.slug}>
                <Link
                  to="/near/$slug"
                  params={{ slug: d.slug }}
                  className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 text-[13.5px] transition hover:border-ink/25"
                >
                  <span className="font-medium text-ink">{d.name}</span>
                  <span className="tabular shrink-0 pl-3 text-[12px] text-ink/50">
                    ~{km.toFixed(1)} km · {formatCommute(commuteMinutes(area, d, "drive"))} drive
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-10">
        <h2 className="text-lg font-semibold tracking-tight">Nearby areas</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {nearby.map((a) => (
            <li key={a.slug}>
              <Link
                to="/neighborhoods/$slug"
                params={{ slug: a.slug }}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-ink/80 transition hover:border-ink/25 hover:text-ink"
              >
                {a.name}
                {page && !page.failed && (
                  <span className="tabular text-[11px] text-ink/45">
                    {page.nearbyCounts[a.slug] ?? 0}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-12">
        <ListYourPlaceCta areaName={area.name} />
      </div>
    </AreaShell>
  );
}
