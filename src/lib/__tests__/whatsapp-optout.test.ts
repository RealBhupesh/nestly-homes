import { describe, expect, it } from "vitest";
import { optKeyword } from "@/lib/whatsapp-inbound.server";

describe("optKeyword", () => {
  it("detects STOP variants", () => {
    for (const s of ["STOP", "stop", " Stop! ", "unsubscribe", "STOP ALL"]) {
      expect(optKeyword(s)).toBe("stop");
    }
  });
  it("detects START variants", () => {
    expect(optKeyword("start")).toBe("start");
    expect(optKeyword("Subscribe")).toBe("start");
  });
  it("ignores ordinary messages", () => {
    expect(optKeyword("2BHK in Baner, please stop by")).toBeNull();
    expect(optKeyword("")).toBeNull();
    expect(optKeyword(null)).toBeNull();
  });
});
