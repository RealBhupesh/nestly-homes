import { describe, expect, it } from "vitest";
import { distanceMeters, evaluatePhotoVerification } from "@/lib/photo-verification";

const now = new Date("2026-11-28T12:00:00Z");
const listing = { lat: 18.5204, lng: 73.8567 };

function capture(
  overrides: Partial<{ lat: number; lng: number; accuracy: number; capturedAt: string }> = {},
) {
  return {
    lat: 18.5205,
    lng: 73.8568,
    accuracy: 20,
    capturedAt: "2026-11-28T11:55:00Z",
    ...overrides,
  };
}

describe("distanceMeters", () => {
  it("is ~0 for identical points and ~111 km per degree of latitude", () => {
    expect(distanceMeters(listing, listing)).toBe(0);
    const d = distanceMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
    expect(d).toBeGreaterThan(110_000);
    expect(d).toBeLessThan(112_000);
  });
});

describe("evaluatePhotoVerification", () => {
  it("verifies a fresh capture on-site", () => {
    const r = evaluatePhotoVerification({
      listing,
      capture: capture(),
      uploadedAt: "2026-11-28T11:56:00Z",
      now,
    });
    expect(r.verified).toBe(true);
    expect(r.distanceM).toBeLessThan(30);
  });

  it("rejects captures beyond 300 m", () => {
    const r = evaluatePhotoVerification({
      listing,
      capture: capture({ lat: 18.5244 }), // ~445 m north
      uploadedAt: "2026-11-28T11:56:00Z",
      now,
    });
    expect(r.verified).toBe(false);
    expect(r.reason).toMatch(/limit 300 m/);
  });

  it("rejects old, future and late-uploaded captures", () => {
    expect(
      evaluatePhotoVerification({
        listing,
        capture: capture({ capturedAt: "2026-10-01T10:00:00Z" }),
        uploadedAt: "2026-10-01T10:01:00Z",
        now,
      }).verified,
    ).toBe(false);
    expect(
      evaluatePhotoVerification({
        listing,
        capture: capture({ capturedAt: "2026-11-28T13:00:00Z" }),
        uploadedAt: "2026-11-28T13:00:00Z",
        now,
      }).reason,
    ).toMatch(/future/);
    expect(
      evaluatePhotoVerification({
        listing,
        capture: capture({ capturedAt: "2026-11-28T10:00:00Z" }),
        uploadedAt: "2026-11-28T11:59:00Z",
        now,
      }).reason,
    ).toMatch(/right after/);
  });

  it("requires a pinned listing and a usable GPS fix", () => {
    expect(
      evaluatePhotoVerification({
        listing: { lat: null, lng: null },
        capture: capture(),
        uploadedAt: "2026-11-28T11:56:00Z",
        now,
      }).reason,
    ).toMatch(/Pin/);
    expect(
      evaluatePhotoVerification({
        listing,
        capture: capture({ accuracy: 900 }),
        uploadedAt: "2026-11-28T11:56:00Z",
        now,
      }).verified,
    ).toBe(false);
  });
});
