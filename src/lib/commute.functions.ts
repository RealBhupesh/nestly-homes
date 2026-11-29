import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// Road-routed commute times (optional). When OSRM_URL is not configured, or the
// routing server fails, the result says so and the UI keeps showing the
// straight-line estimate from src/lib/commute.ts labelled "approx.".

const pt = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const inputSchema = z.object({
  dest: pt,
  origins: z.array(pt.extend({ id: z.string().min(1).max(100) })).max(100),
  mode: z.enum(["walk", "bike", "bus", "drive"]),
});

export type RoutedCommuteInput = z.input<typeof inputSchema>;
export type RoutedCommuteResult =
  | { configured: false }
  | { configured: true; supported: false }
  | { configured: true; supported: true; ok: false }
  | { configured: true; supported: true; ok: true; minutes: Record<string, number | null> };

export const getRoutedCommute = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => inputSchema.parse(input))
  .handler(async ({ data }): Promise<RoutedCommuteResult> => {
    const { osrmBaseUrl, isRoutedMode, routedMinutesTo } = await import("@/lib/osrm.server");
    if (!osrmBaseUrl()) return { configured: false };
    // OSRM has no bus/transit profile — we never pretend otherwise.
    if (!isRoutedMode(data.mode)) return { configured: true, supported: false };

    const { rateLimit, clientIp } = await import("@/lib/rate-limit");
    const { getRequest } = await import("@tanstack/react-start/server");
    let ip = "unknown";
    try {
      ip = clientIp(getRequest());
    } catch {
      /* no request context (e.g. tests) */
    }
    const rl = await rateLimit(`osrm:${ip}`, 60, 600);
    if (!rl.ok) return { configured: true, supported: true, ok: false };

    const mins = await routedMinutesTo(data.dest, data.origins, data.mode);
    if (!mins) return { configured: true, supported: true, ok: false };
    const minutes: Record<string, number | null> = {};
    data.origins.forEach((o, i) => {
      minutes[o.id] = mins[i] ?? null;
    });
    return { configured: true, supported: true, ok: true, minutes };
  });
