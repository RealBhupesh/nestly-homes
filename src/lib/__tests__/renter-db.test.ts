import { describe, expect, it } from "vitest";
import {
  firstName,
  friendlyDbError,
  FEATURE_UNAVAILABLE,
  isMissingColumn,
  isMissingRelation,
  JITSI_URL_RE,
  newJitsiRoomUrl,
  randomToken,
} from "@/lib/renter-db";

describe("renter-db helpers", () => {
  it("detects missing relations and columns", () => {
    expect(isMissingRelation({ code: "42P01" })).toBe(true);
    expect(isMissingRelation({ code: "PGRST205" })).toBe(true);
    expect(isMissingRelation({ message: "Could not find the table 'public.offers'" })).toBe(true);
    expect(isMissingRelation({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingColumn({ code: "42703" })).toBe(true);
    expect(isMissingColumn({ message: 'column messages.offer_id does not exist' })).toBe(true);
    expect(friendlyDbError({ code: "42P01" }).message).toBe(FEATURE_UNAVAILABLE);
    expect(friendlyDbError({ code: "P0001", message: "This group already has 5 members" }).message).toBe(
      "This group already has 5 members",
    );
  });

  it("generates unguessable Jitsi rooms", () => {
    const a = newJitsiRoomUrl();
    const b = newJitsiRoomUrl();
    expect(a).toMatch(JITSI_URL_RE);
    expect(a).not.toBe(b);
    expect(a.startsWith("https://meet.jit.si/Nestly-")).toBe(true);
    expect(randomToken(32)).toMatch(/^[A-Za-z0-9]{32}$/);
  });

  it("extracts first names", () => {
    expect(firstName("Priya Sharma")).toBe("Priya");
    expect(firstName("  ")).toBe("Member");
    expect(firstName(null, "Friend")).toBe("Friend");
  });
});
