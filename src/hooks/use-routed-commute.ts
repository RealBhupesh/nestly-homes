import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getRoutedCommute } from "@/lib/commute.functions";
import { commuteMinutes, type CommuteMode, type CommuteSource } from "@/lib/commute";

interface Origin {
  id: string;
  lat: number;
  lng: number;
}

/**
 * Commute minutes from each origin (listing) to `dest`. Always returns the
 * approx estimate immediately; upgrades to road-routed minutes when the server
 * has OSRM configured and the mode is routable (walk/bike/drive). Per-origin
 * `source` tells the UI which label to show.
 */
export function useRoutedCommute(
  dest: { lat: number; lng: number } | null | undefined,
  mode: CommuteMode,
  origins: Origin[],
  enabled = true,
): { get: (id: string) => { minutes: number; source: CommuteSource } | null; routed: boolean } {
  const fetchRouted = useServerFn(getRoutedCommute);
  const capped = useMemo(() => origins.slice(0, 100), [origins]);
  const key = useMemo(() => capped.map((o) => o.id).join(","), [capped]);

  const q = useQuery({
    queryKey: ["routed-commute", dest?.lat, dest?.lng, mode, key],
    queryFn: () =>
      fetchRouted({
        data: {
          dest: { lat: dest!.lat, lng: dest!.lng },
          origins: capped.map((o) => ({ id: o.id, lat: o.lat, lng: o.lng })),
          mode,
        },
      }),
    enabled: Boolean(enabled && dest && capped.length > 0 && mode !== "bus"),
    staleTime: 30 * 60_000,
    retry: false,
  });

  return useMemo(() => {
    const data = q.data;
    const routed = data && data.configured && data.supported && data.ok ? data.minutes : null;
    const byId = new Map(origins.map((o) => [o.id, o]));
    return {
      routed: Boolean(routed),
      get: (id: string) => {
        const r = routed?.[id];
        if (typeof r === "number") return { minutes: r, source: "routed" as const };
        const o = byId.get(id);
        if (!o || !dest) return null;
        return { minutes: commuteMinutes(o, dest, mode), source: "approx" as const };
      },
    };
  }, [q.data, origins, dest, mode]);
}
