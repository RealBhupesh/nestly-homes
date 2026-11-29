import { describe, expect, it } from "vitest";
import {
  percentile,
  priceVerdict,
  segmentKey,
  segmentLabel,
  segmentPrices,
  summarizePrices,
} from "@/lib/benchmark";

describe("percentile", () => {
  it("interpolates linearly (PERCENTILE.INC)", () => {
    const xs = [10, 20, 30, 40, 50];
    expect(percentile(xs, 0)).toBe(10);
    expect(percentile(xs, 25)).toBe(20);
    expect(percentile(xs, 50)).toBe(30);
    expect(percentile(xs, 75)).toBe(40);
    expect(percentile(xs, 100)).toBe(50);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 25)).toBeCloseTo(1.75);
  });
  it("is order-independent and handles edge cases", () => {
    expect(percentile([50, 10, 40, 20, 30], 50)).toBe(30);
    expect(percentile([7], 90)).toBe(7);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
    expect(percentile([1, 2, 3], 150)).toBe(3);
    expect(percentile([1, 2, 3], -5)).toBe(1);
  });
});

describe("summarizePrices", () => {
  it("summarises and ignores invalid values", () => {
    const s = summarizePrices([12000, 15000, 18000, 0, Number.NaN, 20000, 25000])!;
    expect(s).toEqual({
      n: 5,
      min: 12000,
      max: 25000,
      mean: 18000,
      p25: 15000,
      median: 18000,
      p75: 20000,
    });
  });
  it("returns null when empty", () => {
    expect(summarizePrices([])).toBeNull();
    expect(summarizePrices([0, -1])).toBeNull();
  });
});

describe("priceVerdict", () => {
  const s = { p25: 15000, p75: 20000 };
  it("classifies against the interquartile range", () => {
    expect(priceVerdict(14999, s)).toBe("below");
    expect(priceVerdict(15000, s)).toBe("fair");
    expect(priceVerdict(20000, s)).toBe("fair");
    expect(priceVerdict(20001, s)).toBe("above");
  });
});

describe("segments", () => {
  it("keys flats by BHK and rooms/PGs by type only", () => {
    expect(segmentKey("rent", "apartment", 2)).toBe("rent:apartment:2");
    expect(segmentKey("rent", "apartment", 9)).toBe("rent:apartment:5");
    expect(segmentKey("rent", "pg", 3)).toBe("rent:pg");
    expect(segmentLabel("apartment", 2)).toBe("2 BHK apartment");
    expect(segmentLabel("house", 7)).toBe("5+ BHK house");
    expect(segmentLabel("pg", 1)).toBe("PG");
  });
  it("groups rows, rent first, larger groups first", () => {
    const segs = segmentPrices([
      { mode: "sale", type: "apartment", beds: 2, price: 9_000_000 },
      { mode: "rent", type: "room", beds: 1, price: 8000 },
      { mode: "rent", type: "apartment", beds: 2, price: 20000 },
      { mode: "rent", type: "apartment", beds: 2, price: 24000 },
    ]);
    expect(segs.map((s) => s.key)).toEqual(["rent:apartment:2", "rent:room", "sale:apartment:2"]);
    expect(segs[0].summary.median).toBe(22000);
  });
});
