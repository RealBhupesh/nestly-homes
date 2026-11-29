import { describe, expect, it } from "vitest";
import {
  areaFit,
  budgetFit,
  moveInFit,
  roommateCompatibility,
  WEIGHTS,
  type CompatInput,
} from "@/lib/roommates";

const base: CompatInput = {
  gender: "female",
  preferred_gender: "any",
  city: "Pune",
  preferred_areas: ["Baner", "Aundh"],
  budget_min: 10000,
  budget_max: 15000,
  move_in: "2027-01-01",
  smoking: "no",
  drinking: "occasionally",
  food: "veg",
  pets: "ok_with_pets",
  sleep: "early",
  cleanliness: 4,
  guests: "sometimes",
};

describe("roommateCompatibility", () => {
  it("weights add up to 100", () => {
    expect(Object.values(WEIGHTS).reduce((s, v) => s + v, 0)).toBe(100);
  });

  it("scores identical profiles at 100", () => {
    const r = roommateCompatibility(base, { ...base });
    expect(r.compatible).toBe(true);
    expect(r.score).toBe(100);
    expect(r.reasons).toContain("Budgets overlap");
    expect(r.warnings).toHaveLength(0);
  });

  it("is symmetric", () => {
    const b: CompatInput = {
      ...base,
      smoking: "yes",
      sleep: "late",
      budget_min: 14000,
      budget_max: 22000,
    };
    expect(roommateCompatibility(base, b).score).toBe(roommateCompatibility(b, base).score);
  });

  it("applies gender preference as a hard filter both ways", () => {
    const male: CompatInput = { ...base, gender: "male" };
    const femaleOnly: CompatInput = { ...base, preferred_gender: "female" };
    const r = roommateCompatibility(femaleOnly, male);
    expect(r.compatible).toBe(false);
    expect(r.score).toBe(0);
    expect(roommateCompatibility(male, femaleOnly).compatible).toBe(false);
    expect(roommateCompatibility({ ...base, preferred_gender: "any" }, male).compatible).toBe(true);
  });

  it("treats 'prefer not to say' as not matching a specific preference", () => {
    const r = roommateCompatibility(
      { ...base, preferred_gender: "female" },
      { ...base, gender: "prefer_not" },
    );
    expect(r.compatible).toBe(false);
  });

  it("penalises lifestyle clashes and reports them", () => {
    const b: CompatInput = {
      ...base,
      smoking: "yes",
      food: "non_veg",
      pets: "has_pets",
      sleep: "late",
      cleanliness: 1,
      guests: "often",
    };
    const r = roommateCompatibility({ ...base, pets: "no_pets", guests: "rarely" }, b);
    expect(r.score).toBeLessThanOrEqual(70);
    expect(r.warnings).toEqual(
      expect.arrayContaining([
        "Different views on smoking",
        "Different food habits",
        "Pet preferences clash",
        "Different sleep schedules",
      ]),
    );
  });

  it("gives zero area credit across cities", () => {
    const r = roommateCompatibility(base, { ...base, city: "Mumbai" });
    expect(r.warnings).toContain("Looking in different cities");
    expect(r.score).toBe(100 - WEIGHTS.area);
  });

  it("gives half credit for unknown answers", () => {
    const blank: CompatInput = {
      gender: "male",
      preferred_gender: "any",
      city: "Pune",
      preferred_areas: [],
      budget_min: null,
      budget_max: null,
      move_in: null,
      smoking: null,
      drinking: null,
      food: null,
      pets: null,
      sleep: null,
      cleanliness: null,
      guests: null,
    };
    expect(roommateCompatibility(blank, base).score).toBe(50);
  });

  it("orders a close match above a distant one", () => {
    const close = roommateCompatibility(base, { ...base, budget_min: 12000, budget_max: 16000 });
    const far = roommateCompatibility(base, {
      ...base,
      budget_min: 30000,
      budget_max: 40000,
      preferred_areas: ["Hadapsar"],
      move_in: "2027-06-01",
    });
    expect(close.score).toBeGreaterThan(far.score);
  });
});

describe("component fits", () => {
  it("budgetFit handles overlap, small gaps and missing data", () => {
    expect(budgetFit(10000, 15000, 10000, 15000)).toBe(1);
    expect(budgetFit(10000, 15000, 15500, 20000)).toBe(0.4);
    expect(budgetFit(10000, 15000, 40000, 50000)).toBe(0);
    expect(budgetFit(null, null, 1, 2)).toBeNull();
  });
  it("areaFit is case-insensitive", () => {
    expect(areaFit(["baner"], ["Baner "])).toBe(1);
    expect(areaFit(["Baner"], ["Wakad"])).toBe(0);
    expect(areaFit([], ["Wakad"])).toBeNull();
  });
  it("moveInFit buckets by days apart", () => {
    expect(moveInFit("2027-01-01", "2027-01-10")).toBe(1);
    expect(moveInFit("2027-01-01", "2027-01-25")).toBe(0.7);
    expect(moveInFit("2027-01-01", "2027-02-20")).toBe(0.4);
    expect(moveInFit("2027-01-01", "2027-05-01")).toBe(0);
  });
});
