import { describe, expect, it } from "vitest";
import {
  inQuietHours,
  istHour,
  normalizePrefs,
  resolveChannels,
  safeNotificationUrl,
} from "@/lib/notification-prefs";

// 12:00 UTC = 17:30 IST; 18:00 UTC = 23:30 IST
const noonUtc = new Date("2026-11-28T12:00:00Z");
const lateUtc = new Date("2026-11-28T18:00:00Z");

describe("notification prefs", () => {
  it("defaults: email + push on, whatsapp off", () => {
    expect(resolveChannels(normalizePrefs(null), "message", noonUtc)).toEqual({
      email: true,
      push: true,
      whatsapp: false,
    });
  });
  it("IST hour + quiet-hours wrap", () => {
    expect(istHour(noonUtc)).toBe(17);
    expect(istHour(lateUtc)).toBe(23);
    const q = { quiet_hours_start: 22, quiet_hours_end: 7 };
    expect(inQuietHours(q, 23)).toBe(true);
    expect(inQuietHours(q, 3)).toBe(true);
    expect(inQuietHours(q, 7)).toBe(false);
    expect(inQuietHours({ quiet_hours_start: 9, quiet_hours_end: 9 }, 9)).toBe(false);
  });
  it("quiet hours hold push/whatsapp but not email or system", () => {
    const p = normalizePrefs({
      whatsapp: true,
      whatsapp_opt_in_at: "2026-11-01T00:00:00Z",
      quiet_hours_start: 22,
      quiet_hours_end: 7,
    });
    expect(resolveChannels(p, "message", lateUtc)).toEqual({
      email: true,
      push: false,
      whatsapp: false,
    });
    expect(resolveChannels(p, "message", noonUtc)).toEqual({
      email: true,
      push: true,
      whatsapp: true,
    });
    expect(resolveChannels(p, "system", lateUtc).push).toBe(true);
  });
  it("whatsapp needs opt-in timestamp and a default/overridden kind", () => {
    const base = { whatsapp: true, whatsapp_opt_in_at: "2026-11-01T00:00:00Z" };
    expect(resolveChannels(normalizePrefs({ whatsapp: true }), "tour", noonUtc).whatsapp).toBe(
      false,
    );
    expect(resolveChannels(normalizePrefs(base), "alert", noonUtc).whatsapp).toBe(false);
    expect(
      resolveChannels(
        normalizePrefs({ ...base, kinds: { alert: { whatsapp: true } } }),
        "alert",
        noonUtc,
      ).whatsapp,
    ).toBe(true);
  });
  it("per-kind overrides switch channels off; globals are master switches", () => {
    const p = normalizePrefs({ kinds: { alert: { email: false } } });
    expect(resolveChannels(p, "alert", noonUtc).email).toBe(false);
    expect(resolveChannels(p, "tour", noonUtc).email).toBe(true);
    const off = normalizePrefs({ push: false, kinds: { tour: { push: true } } });
    expect(resolveChannels(off, "tour", noonUtc).push).toBe(false);
  });
  it("normalizePrefs drops junk", () => {
    const p = normalizePrefs({
      quiet_hours_start: 99,
      kinds: { bogus: { email: false }, tour: { email: "no", push: false } } as never,
    });
    expect(p.quiet_hours_start).toBeNull();
    expect(p.kinds).toEqual({ tour: { push: false } });
  });
  it("safeNotificationUrl only allows in-app paths", () => {
    expect(safeNotificationUrl("/dashboard/inbox")).toBe("/dashboard/inbox");
    expect(safeNotificationUrl("//evil.com")).toBeNull();
    expect(safeNotificationUrl("https://evil.com")).toBeNull();
    expect(safeNotificationUrl("/\\evil.com")).toBeNull();
    expect(safeNotificationUrl("javascript:alert(1)")).toBeNull();
  });
});
