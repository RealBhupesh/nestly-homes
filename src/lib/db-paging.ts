// Supabase (PostgREST) caps every response at `max-rows` (1000 by default), so
// `.limit(5000)` silently returns at most 1000 rows. Use fetchAllRows() for
// any query that may legitimately exceed that (crons, admin totals, stats).

type PageResult = { data: unknown[] | null; error: { message: string; code?: string } | null };

export const DB_PAGE_SIZE = 1000;

/**
 * Run `build(from, to)` page by page (inclusive range) until a short page or
 * `max` rows. `build` must apply a stable `.order(...)` so pages don't overlap.
 * Returns the first error instead of throwing, mirroring supabase-js.
 */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<PageResult>,
  opts: { max?: number; label?: string } = {},
): Promise<{ data: T[]; error: PageResult["error"]; truncated: boolean }> {
  const max = opts.max ?? 50_000;
  const out: T[] = [];
  for (let from = 0; from < max; from += DB_PAGE_SIZE) {
    const want = Math.min(DB_PAGE_SIZE, max - from);
    const { data, error } = await build(from, from + want - 1);
    if (error) return { data: out, error, truncated: false };
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < want) return { data: out, error: null, truncated: false };
  }
  console.warn(`[db] ${opts.label ?? "query"} hit max (${max}); results truncated.`);
  return { data: out, error: null, truncated: true };
}

/** Split an array into chunks (e.g. for `.in()` filters that would make the URL too long). */
export function chunk<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}
