import { formatCommute, haversineKm, nearestMetro } from "@/lib/commute";
import { cityFor } from "@/lib/cities";

function km(d: number) {
  return d < 1 ? `${Math.round((d * 1000) / 50) * 50} m` : `${d.toFixed(1)} km`;
}

/**
 * Nearest metro stations (static station list) with an approximate walking
 * time. Not real-time transit data. Renders nothing for invalid coordinates.
 */
export function NearbyTransit({
  lat,
  lng,
  limit = 2,
  className = "",
}: {
  lat: number | null | undefined;
  lng: number | null | undefined;
  limit?: number;
  className?: string;
}) {
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  const city = cityFor({ lat, lng });
  if (!city || city.metro.length === 0) return null;

  const stations = nearestMetro(lat, lng, { limit, maxKm: 5, citySlug: city.slug });
  const fallback =
    stations.length === 0
      ? city.metro.map((s) => ({ s, d: haversineKm({ lat, lng }, s) })).sort((a, b) => a.d - b.d)[0]
      : null;

  return (
    <section
      aria-label="Nearby metro"
      className={`rounded-2xl border border-border bg-card p-4 sm:p-5 ${className}`}
    >
      <h3 className="text-sm font-semibold text-ink">Nearest metro</h3>
      {stations.length > 0 ? (
        <ul className="mt-3 grid gap-2.5">
          {stations.map(({ station, distanceKm, walkMinutes }) => (
            <li key={station.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium text-ink">{station.name}</div>
                <div className="truncate text-[11.5px] text-ink/50">
                  {station.lines.join(" · ")}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="tabular text-[13px] font-semibold text-ink">{km(distanceKm)}</div>
                <div className="text-[11.5px] text-ink/50">
                  {distanceKm <= 2.5 ? `${formatCommute(walkMinutes)} walk` : "auto / bus distance"}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[12.5px] leading-snug text-ink/60">
          No metro station within 5 km.
          {fallback ? ` The closest is ${fallback.s.name}, about ${km(fallback.d)} away.` : ""}
        </p>
      )}
      <p className="mt-3 text-[11px] leading-snug text-ink/45">
        Straight-line distance; walking times are rough estimates. Check Maha-Metro for current
        services and timings.
      </p>
    </section>
  );
}
