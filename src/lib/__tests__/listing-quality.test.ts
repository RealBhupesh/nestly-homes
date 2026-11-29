import { describe, expect, it } from "vitest";
import { scoreListing } from "@/lib/listing-quality";

const perfect = {
  description: "x".repeat(320),
  cover_photo_url: "https://example.com/c.jpg",
  latitude: 18.5,
  longitude: 73.8,
  amenities: ["Wi-Fi", "AC", "Geyser", "Parking", "Lift"],
  deposit_amount: 50000,
  available_from: "2026-12-01",
  property_type: "apartment",
  mode: "rent",
};

describe("scoreListing", () => {
  it("scores 100 when every check passes", () => {
    const r = scoreListing(perfect, 6, null, null, {
      ownerVerified: true,
      hasVideo: true,
      verifiedPhotos: 2,
    });
    expect(r.score).toBe(100);
    expect(r.grade).toBe("great");
    expect(r.nudges).toEqual([]);
  });

  it("scores 0 for an empty listing and prioritizes photos first", () => {
    const r = scoreListing({}, 0);
    expect(r.score).toBe(0);
    expect(r.grade).toBe("poor");
    expect(r.nudges[0].id).toBe("photos");
    expect(r.nudges.length).toBe(10);
  });

  it("gives partial credit for photos and description", () => {
    const r = scoreListing({ ...perfect, description: "x".repeat(150) }, 2, null, null, {
      ownerVerified: true,
      hasVideo: true,
      verifiedPhotos: 1,
    });
    // photos: 20*0.4=8 of 20 (−12), description: 15*0.5=7.5 of 15 (−7.5) → 80.5
    expect(r.score).toBe(81);
    expect(r.nudges.map((n) => n.id)).toEqual(["photos", "description"]);
    expect(r.nudges[0].message).toMatch(/3 more photos/);
  });

  it("adds a units check only for pg / room listings", () => {
    const apt = scoreListing(perfect, 5);
    expect(apt.checks.some((c) => c.id === "units")).toBe(false);
    const pg = scoreListing({ ...perfect, property_type: "pg" }, 5, { count: 0 });
    expect(pg.checks.some((c) => c.id === "units")).toBe(true);
    expect(pg.nudges.some((n) => n.id === "units")).toBe(true);
    const pgDone = scoreListing({ ...perfect, property_type: "pg" }, 5, { count: 3 });
    expect(pgDone.nudges.some((n) => n.id === "units")).toBe(false);
  });

  it("treats a 0 deposit as set but null as missing", () => {
    expect(
      scoreListing({ ...perfect, deposit_amount: 0 }, 5).nudges.some((n) => n.id === "deposit"),
    ).toBe(false);
    expect(
      scoreListing({ ...perfect, deposit_amount: null }, 5).nudges.some((n) => n.id === "deposit"),
    ).toBe(true);
  });

  it("emits an insight when views don't convert", () => {
    const r = scoreListing(perfect, 5, null, { views: 40, messages: 0 });
    expect(r.insight).toMatch(/40 views/);
    expect(scoreListing(perfect, 5, null, { views: 5, messages: 0 }).insight).toBeNull();
  });
});
