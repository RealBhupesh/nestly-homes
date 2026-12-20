import { describe, expect, it } from "vitest";
import { chunk, fetchAllRows, DB_PAGE_SIZE } from "@/lib/db-paging";

describe("fetchAllRows", () => {
  const table = Array.from({ length: 2500 }, (_, i) => ({ i }));
  const build = (from: number, to: number) =>
    Promise.resolve({ data: table.slice(from, to + 1), error: null });

  it("reads past the 1000-row page cap", async () => {
    const r = await fetchAllRows<{ i: number }>(build);
    expect(r.data).toHaveLength(2500);
    expect(r.truncated).toBe(false);
  });
  it("respects max", async () => {
    const r = await fetchAllRows<{ i: number }>(build, { max: 1500 });
    expect(r.data).toHaveLength(1500);
    expect(r.truncated).toBe(true);
  });
  it("returns errors", async () => {
    const r = await fetchAllRows(() => Promise.resolve({ data: null, error: { message: "x" } }));
    expect(r.error?.message).toBe("x");
  });
  it("page size is 1000", () => expect(DB_PAGE_SIZE).toBe(1000));
});

describe("chunk", () => {
  it("splits", () => expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));
});
