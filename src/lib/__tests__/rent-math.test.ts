import { describe, expect, it } from "vitest";
import {
  addMonths,
  clipToTenancy,
  dueDateFor,
  financialYearOf,
  fyLabel,
  needsRevenueStamp,
  panLikelyNeeded,
  periodRange,
  receiptPeriods,
  reminderTarget,
  tenancyFinancialYears,
} from "@/lib/rent-math";

describe("period arithmetic", () => {
  it("adds months across year boundaries", () => {
    expect(addMonths("2026-11", 1)).toBe("2026-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-03", 12)).toBe("2027-03");
  });
  it("builds inclusive ranges", () => {
    expect(periodRange("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(periodRange("2027-02", "2026-11")).toEqual([]);
  });
});

describe("financial year", () => {
  it("April starts a new FY", () => {
    expect(financialYearOf("2026-03")).toBe(2025);
    expect(financialYearOf("2026-04")).toBe(2026);
    expect(financialYearOf("2027-01")).toBe(2026);
    expect(fyLabel(2026)).toBe("FY 2026-27");
    expect(fyLabel(2099)).toBe("FY 2099-00");
  });
});

describe("receiptPeriods", () => {
  it("monthly: 12 months Apr → Mar", () => {
    const m = receiptPeriods("monthly", 2026);
    expect(m).toHaveLength(12);
    expect(m[0].months).toEqual(["2026-04"]);
    expect(m[11].months).toEqual(["2027-03"]);
  });
  it("quarterly: Indian FY quarters", () => {
    const q = receiptPeriods("quarterly", 2026);
    expect(q.map((x) => x.months)).toEqual([
      ["2026-04", "2026-05", "2026-06"],
      ["2026-07", "2026-08", "2026-09"],
      ["2026-10", "2026-11", "2026-12"],
      ["2027-01", "2027-02", "2027-03"],
    ]);
    expect(q[3].label).toContain("Q4 FY 2026-27");
  });
  it("annual: whole FY", () => {
    const a = receiptPeriods("annual", 2026);
    expect(a).toHaveLength(1);
    expect(a[0].months).toHaveLength(12);
  });
});

describe("clipToTenancy", () => {
  const fy = receiptPeriods("annual", 2026)[0].months;
  it("drops months before the start and after today", () => {
    const today = new Date(Date.UTC(2026, 10, 28)); // 28 Nov 2026
    expect(clipToTenancy(fy, "2026-08-15", null, today)).toEqual([
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
  });
  it("respects an end date", () => {
    const today = new Date(Date.UTC(2027, 5, 1));
    expect(clipToTenancy(fy, "2026-01-01", "2026-06-30", today)).toEqual([
      "2026-04",
      "2026-05",
      "2026-06",
    ]);
  });
  it("lists financial years touched", () => {
    expect(tenancyFinancialYears("2025-02-01", null, new Date(Date.UTC(2026, 10, 1)))).toEqual([
      2024, 2025, 2026,
    ]);
  });
});

describe("thresholds", () => {
  it("PAN likely needed above ₹1 lakh a year", () => {
    expect(panLikelyNeeded(8333)).toBe(false); // 99,996
    expect(panLikelyNeeded(8334)).toBe(true); // 1,00,008
  });
  it("revenue stamp only for cash above ₹5,000", () => {
    expect(needsRevenueStamp(5000, "cash")).toBe(false);
    expect(needsRevenueStamp(5001, "cash")).toBe(true);
    expect(needsRevenueStamp(50000, "upi")).toBe(false);
  });
});

describe("reminders", () => {
  it("targets 3 days ahead in IST, crossing months", () => {
    // 29 Nov 2026 20:00 UTC = 30 Nov 01:30 IST → +3 days = 3 Dec
    expect(reminderTarget(new Date(Date.UTC(2026, 10, 29, 20, 0)), 3)).toEqual({
      day: 3,
      period: "2026-12",
    });
    expect(reminderTarget(new Date(Date.UTC(2026, 10, 2, 3, 0)), 3)).toEqual({
      day: 5,
      period: "2026-11",
    });
  });
  it("due date clamps to 1–28", () => {
    expect(dueDateFor("2026-02", 5)).toBe("2026-02-05");
    expect(dueDateFor("2026-02", 31)).toBe("2026-02-28");
  });
});
