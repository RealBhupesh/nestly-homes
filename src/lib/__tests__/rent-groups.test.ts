import { describe, expect, it } from "vitest";
import { groupIntroMessage, splitRent, tallyVotes } from "@/lib/rent-groups";

const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

describe("splitRent", () => {
  it("splits equally when no shares are set, summing exactly", () => {
    const r = splitRent(25000, [
      { userId: "a", sharePct: null },
      { userId: "b", sharePct: null },
      { userId: "c", sharePct: null },
    ]);
    expect(sum(r)).toBe(25000);
    expect(r.map((x) => x.amount).sort()).toEqual([8333, 8333, 8334]);
  });

  it("honours explicit shares and splits the rest among unset members", () => {
    const r = splitRent(30000, [
      { userId: "a", sharePct: 50 },
      { userId: "b", sharePct: null },
      { userId: "c", sharePct: null },
    ]);
    expect(r[0]).toMatchObject({ amount: 15000, pct: 50 });
    expect(r[1].amount).toBe(7500);
    expect(r[2].amount).toBe(7500);
  });

  it("normalises shares that exceed 100", () => {
    const r = splitRent(20000, [
      { userId: "a", sharePct: 100 },
      { userId: "b", sharePct: 100 },
    ]);
    expect(r.map((x) => x.amount)).toEqual([10000, 10000]);
    expect(sum(r)).toBe(20000);
  });

  it("normalises shares that add up to less than 100 when all are set", () => {
    const r = splitRent(9000, [
      { userId: "a", sharePct: 20 },
      { userId: "b", sharePct: 40 },
    ]);
    expect(r.map((x) => x.amount)).toEqual([3000, 6000]);
  });

  it("handles empty input and zero rent", () => {
    expect(splitRent(1000, [])).toEqual([]);
    expect(sum(splitRent(0, [{ userId: "a", sharePct: null }]))).toBe(0);
  });
});

describe("tallyVotes", () => {
  it("counts up/down votes", () => {
    expect(tallyVotes([{ vote: 1 }, { vote: 1 }, { vote: -1 }, { vote: 0 }])).toEqual({
      up: 2,
      down: 1,
      score: 1,
    });
  });
});

describe("groupIntroMessage", () => {
  it("lists first names naturally", () => {
    const m = groupIntroMessage({
      groupName: "Baner gang",
      firstNames: ["Asha", "Ravi", "Meera"],
      listingTitle: "2BHK in Baner",
    });
    expect(m).toContain("group of 3 (Asha, Ravi and Meera)");
    expect(m).toContain("“2BHK in Baner”");
  });
});
