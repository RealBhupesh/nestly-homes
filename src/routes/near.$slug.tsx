import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { getNearPage, NEAR_RADII, type NearListing } from "@/lib/areas.functions";
import { getNearDestination, getNeighbourhood } from "@/lib/cities";
import {
  MODE_ICON,
  MODE_LABEL,
  commuteMinutes,
  formatCommute,
  nearestMetro,
  type CommuteMode,
} from "@/lib/commute";
import { hasCoords } from "@/lib/listings-data";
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

const searchSchema = z.object({
  km: fallback(z.number(), 0).default(0),
  mode: fallback(z.enum(["rent", "sale"]), "rent").default("rent"),
});

function radiusFor(km: number, fallbackKm: number): number {
  return (NEAR_RADII as readonly number[]).includes(km) ? km : fallbackKm;
}

export const Route = createFileRoute("/near/$slug")({
  validateSearch: zodValidator(searchSchema),
  loaderDeps: ({ search }) => ({ km: search.km, mode: search.mode }),
  loader: async ({ params, deps }) => {
    const found = getNearDestination(params.slug);
    if (!found || !found.city.launched) throw notFound();
    const km = radiusFor(deps.km, found.dest.radiusKm);
    let page = null;
    try {
      page = await getNearPage({ data: { slug: params.slug, km, mode: deps.mode } });
    } catch {
      page = null;
    }
    return { slug: params.slug, km, mode: deps.mode, page };
  },
  staleTime: 5 * 60_000,
  head: ({ params, loaderData }) => {
    const found = getNearDestination(params.slug);
    if (!found)
      return {
        meta: [{ title: `Not found · ${SITE_NAME}` }, { name: "robots", content: "noindex" }],
      };
    const { city, dest } = found;
    const path = `/near/${dest.slug}`;
    const total = loaderData?.page?.total ?? 0;
    const what = loaderData?.mode === "sale" ? "Homes for sale" : "Rooms, PGs & flats for rent";
    const base = pageHead({
      title: `${what} near ${dest.shortName}, ${city.name}`,
      description: `${what} near ${dest.name}, sorted by distance, with approximate commute times. ${
        total > 0 ? `${total} live listing${total === 1 ? "" : "s"} direct from owners. ` : ""
      }No brokerage on Nestly.`,
      path,
    });
    const items = loaderData?.page?.items ?? [];
    // Canonical always points at the default view (no km/mode params).
    return {
      ...base,
      scripts: [
        jsonLdScript({
          "@context": "https://schema.org",
          "@type": dest.kind === "college" ? "CollegeOrUniversity" : "Place",
          name: dest.name,
          url: absoluteUrl(path),
          geo: { "@type": "GeoCoordinates", latitude: dest.lat, longitude: dest.lng },
          address: {
            "@type": "PostalAddress",
            addressLocality: city.name,
            addressRegion: city.state,
            addressCountry: "IN",
          },
        }),
        jsonLdScript({
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Listings near ${dest.name}`,
          numberOfItems: items.length,
          itemListElement: items.map((it, i) => ({
            "@type": "ListItem",
            position: i + 1,
            url: absoluteUrl(`/listing/${it.listing.id}`),
            name: it.listing.title,
          })),
        }),
      ],
    };
  },
  notFoundComponent: () => (
    <AreaShell>
      <div className="mx-auto max-w-xl pt-8 text-center">
        <h1 className="text-3xl font-semibold text-ink">We don't have a page for that place</h1>
        <Link
          to="/neighborhoods"
          className="mt-6 inline-flex rounded-full bg-ink px-4 py-2 text-sm font-semibold text-cream"
        >
          Browse area guides
        </Link>
      </div>
    </AreaShell>
  ),
  component: NearPage,
});

const SHOWN_MODES: CommuteMode[] = ["walk", "bike", "bus", "drive"];

function CommuteRow({ item, dest }: { item: NearListing; dest: { lat: number; lng: number } }) {
  const l = item.listing;
  if (!hasCoords(l)) return null;
  const modes = item.distanceKm <= 2.5 ? SHOWN_MODES : SHOWN_MODES.filter((m) => m !== "walk");
  return (
    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11.5px] text-ink/60">
      {modes.map((m) => {
        const routed = item.routed[m];
        const label =
          typeof routed === "number"
            ? formatCommute(routed, "routed")
            : formatCommute(commuteMinutes(l, dest, m), "approx");
        return (
          <li key={m} className="tabular">
            <span aria-hidden>{MODE_ICON[m]}</span>{" "}
            <span className="sr-only">{MODE_LABEL[m]}: </span>
            {label}
          </li>
        );
      })}
    </ul>
  );
}

function NearPage() {
  const { slug, km, mode, page } = Route.useLoaderData();
  const navigate = useNavigate({ from: "/near/$slug" });
  const { city, dest } = getNearDestination(slug)!;
  const area = getNeighbourhood(dest.area)?.area;
  const metro = nearestMetro(dest.lat, dest.lng, { citySlug: city.slug, limit: 2, maxKm: 3 });
  const failed = !page || page.failed;
  const items = page?.items ?? [];
  const others = city.near.filter((n) => n.slug !== dest.slug && n.kind === dest.kind);

  return (
    <AreaShell>
      <nav aria-label="Breadcrumb" className="text-[12.5px] text-ink/50">
        <Link to="/neighborhoods" className="hover:text-ink">
          Neighbourhoods
        </Link>
        {area && (
          <>
            <span className="mx-1.5">/</span>
            <Link to="/neighborhoods/$slug" params={{ slug: area.slug }} className="hover:text-ink">
              {area.name}
            </Link>
          </>
        )}
      </nav>
      <div className="mt-3">
        <Eyebrow>
          {dest.kind === "college" ? "Near campus" : dest.kind === "office" ? "Near work" : "Near"}{" "}
          · {city.name}
        </Eyebrow>
        <h1 className="mt-2 font-display text-4xl font-bold tracking-tight text-ink sm:text-5xl">
          {mode === "sale" ? "Homes for sale" : "Places to rent"} near {dest.shortName}
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink/70">
          {dest.blurb} Listings below are within {km} km in a straight line, nearest first.
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <div
          className="inline-flex rounded-full bg-muted p-1 text-xs font-semibold"
          role="group"
          aria-label="Listing type"
        >
          {(["rent", "sale"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => navigate({ search: (s) => ({ ...s, mode: m }) })}
              className={`rounded-full px-3 py-1.5 transition ${mode === m ? "bg-card text-ink shadow-tactile" : "text-ink/60"}`}
            >
              {m === "rent" ? "Rent" : "Buy"}
            </button>
          ))}
        </div>
        <div
          className="inline-flex rounded-full bg-muted p-1 text-xs font-semibold"
          role="group"
          aria-label="Distance"
        >
          {NEAR_RADII.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={km === r}
              onClick={() => navigate({ search: (s) => ({ ...s, km: r }) })}
              className={`rounded-full px-3 py-1.5 transition ${km === r ? "bg-card text-ink shadow-tactile" : "text-ink/60"}`}
            >
              {r} km
            </button>
          ))}
        </div>
      </div>

      {failed ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-3 text-[13px] text-ink/60">
          Live listings couldn't be loaded right now. Try again in a moment.
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label={`Within ${km} km`} value={page.total} hint="live listings" />
          {metro.length > 0 ? (
            <StatTile
              label="Nearest metro"
              value={<span className="text-base">{metro[0].station.name}</span>}
              hint={`~${metro[0].distanceKm.toFixed(1)} km`}
            />
          ) : (
            <StatTile label="Nearest metro" value="—" hint="none within 3 km" />
          )}
          {area && <StatTile label="Area" value={<span className="text-base">{area.name}</span>} />}
          <StatTile
            label="Commute times"
            value={
              <span className="text-base">
                {page.source === "routed" ? "Road-routed" : "Approx."}
              </span>
            }
            hint="no live traffic"
          />
        </div>
      )}

      <div className="mt-8">
        <AreaMap
          listings={items.map((i) => i.listing)}
          centre={dest}
          radiusKm={km}
          label={dest.shortName}
        />
      </div>

      <section className="mt-10">
        <h2 className="text-xl font-semibold tracking-tight">Nearest first</h2>
        <p className="mt-1 text-[12px] text-ink/50">
          {page?.source === "routed"
            ? "Walk, bike and drive times are road-routed without live traffic; bus times are approx. estimates."
            : "Times are approx. estimates from straight-line distance and average speeds, not live traffic or transit data."}
        </p>
        {items.length > 0 ? (
          <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((it) => (
              <li key={it.listing.id}>
                <ListingCard
                  listing={it.listing}
                  distanceKm={it.distanceKm}
                  distanceLabel={dest.shortName}
                />
                <CommuteRow item={it} dest={dest} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-4 rounded-2xl border border-dashed border-border bg-card p-6 text-[14px] text-ink/60">
            No {mode === "sale" ? "homes for sale" : "rentals"} within {km} km of {dest.shortName}{" "}
            right now.
            {km < 8 && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() => navigate({ search: (s) => ({ ...s, km: 8 }) })}
                  className="font-semibold text-primary hover:underline"
                >
                  Widen to 8 km
                </button>
              </>
            )}
          </div>
        )}
        {page && page.total > items.length && (
          <p className="mt-4 text-[13px] text-ink/60">
            Showing the nearest {items.length} of {page.total}.{" "}
            <Link
              to="/search"
              search={{ mode, lat: dest.lat, lng: dest.lng, radius: km, label: dest.shortName }}
              className="font-semibold text-primary hover:underline"
            >
              See all on the map
            </Link>
          </p>
        )}
      </section>

      {!failed && page.segments.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xl font-semibold tracking-tight">What owners are asking nearby</h2>
          <div className="mt-4">
            <SegmentTable
              segments={page.segments}
              caption={`Asking prices from ${page.total} live listing${page.total === 1 ? "" : "s"} within ${km} km`}
            />
          </div>
        </section>
      )}

      {others.length > 0 && (
        <section className="mt-10">
          <h2 className="text-lg font-semibold tracking-tight">
            {dest.kind === "college"
              ? "Other campuses"
              : dest.kind === "office"
                ? "Other offices"
                : "Other places"}
          </h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {others.map((n) => (
              <li key={n.slug}>
                <Link
                  to="/near/$slug"
                  params={{ slug: n.slug }}
                  className="inline-flex rounded-full border border-border bg-card px-3.5 py-1.5 text-[13px] text-ink/80 transition hover:border-ink/25 hover:text-ink"
                >
                  Near {n.shortName}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-12">
        <ListYourPlaceCta areaName={area ? area.name : `the ${dest.shortName} area`} />
      </div>
    </AreaShell>
  );
}
