import { describe, expect, it } from "vitest";
import { assessListingRisk, assessMessageRisk } from "@/lib/scam-rules";
import {
  amountInWords,
  endDate,
  estimateStampDuty,
  defaultAgreement,
  rentSchedule,
} from "@/lib/agreement-template";
import { responseStats } from "@/lib/reputation.functions";

describe("assessMessageRisk", () => {
  it("does not flag an ordinary message", () => {
    const r = assessMessageRisk("Hi, is the flat still available? Can I visit on Saturday?");
    expect(r.score).toBe(0);
    expect(r.block).toBe(false);
  });

  it("flags token before visit via UPI", () => {
    const r = assessMessageRisk(
      "Please pay token amount 5000 on GPay to book the flat before visit",
    );
    expect(r.score).toBeGreaterThanOrEqual(60);
    expect(r.reasons.join(" ")).toMatch(/before a visit/);
    expect(r.block).toBe(false);
  });

  it("blocks payment-before-visit plus a shortened link", () => {
    const r = assessMessageRisk("Send advance first to reserve the flat, pay here bit.ly/abc123");
    expect(r.block).toBe(true);
  });

  it("flags the army / courier keys story", () => {
    const r = assessMessageRisk("I am in army, posted in Jammu. Keys will be sent by courier.");
    expect(r.reasons.some((x) => /army/.test(x))).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(40);
  });

  it("flags off-platform pushes", () => {
    expect(assessMessageRisk("WhatsApp me on +91 98765 43210").score).toBeGreaterThan(0);
  });
});

describe("assessListingRisk", () => {
  it("flags price far below median", () => {
    const r = assessListingRisk({
      title: "2BHK",
      description: "Nice flat",
      price: 8000,
      medianPrice: 25000,
    });
    expect(r.reasons.some((x) => /below the area median/.test(x))).toBe(true);
  });
  it("leaves a normal listing alone", () => {
    const r = assessListingRisk({
      title: "2BHK Baner",
      description: "Sunny flat",
      price: 24000,
      medianPrice: 25000,
    });
    expect(r.score).toBe(0);
  });
});

describe("agreement template", () => {
  it("writes Indian amounts in words", () => {
    expect(amountInWords(150000)).toBe("One Lakh Fifty Thousand");
    expect(amountInWords(25500)).toBe("Twenty Five Thousand Five Hundred");
  });
  it("computes the end date", () => {
    expect(endDate("2026-01-01", 11)?.toISOString().slice(0, 10)).toBe("2026-11-30");
  });
  it("escalates yearly", () => {
    const s = rentSchedule({ rent: 20000, periodMonths: 24, escalationPct: 5 });
    expect(s).toEqual([
      { fromMonth: 1, toMonth: 12, rent: 20000 },
      { fromMonth: 13, toMonth: 24, rent: 21000 },
    ]);
  });
  it("estimates stamp duty with a ₹100 minimum", () => {
    const d = { ...defaultAgreement(), rent: 20000, deposit: 100000, periodMonths: 11 };
    // 0.25% of (220000 + 9166.67) = 572.9 → 600
    expect(estimateStampDuty(d).stampDuty).toBe(600);
    expect(estimateStampDuty(defaultAgreement()).stampDuty).toBe(100);
  });
});

describe("responseStats", () => {
  it("needs at least 3 conversations", () => {
    expect(responseStats("o", [], []).rate).toBeNull();
  });
  it("computes rate and median", () => {
    const t = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
    const convs = ["a", "b", "c"].map((id) => ({ id, seeker_id: `s${id}` }));
    const msgs = [
      { conversation_id: "a", sender_id: "sa", created_at: t(0) },
      { conversation_id: "a", sender_id: "o", created_at: t(10) },
      { conversation_id: "b", sender_id: "sb", created_at: t(0) },
      { conversation_id: "b", sender_id: "o", created_at: t(30) },
      { conversation_id: "c", sender_id: "sc", created_at: t(0) },
    ];
    const r = responseStats("o", convs, msgs);
    expect(r.rate).toBeCloseTo(2 / 3);
    expect(r.medianMinutes).toBe(20);
  });
});
