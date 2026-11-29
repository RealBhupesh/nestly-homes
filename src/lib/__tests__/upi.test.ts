import { describe, expect, it } from "vitest";
import { buildUpiLink, formatUpiAmount, isValidVpa, rentNote } from "@/lib/upi";

describe("isValidVpa", () => {
  it("accepts common UPI IDs", () => {
    expect(isValidVpa("ravi.k@okhdfcbank")).toBe(true);
    expect(isValidVpa("9876543210@ybl")).toBe(true);
    expect(isValidVpa("a_b-c@paytm")).toBe(true);
  });
  it("rejects junk", () => {
    expect(isValidVpa("ravi")).toBe(false);
    expect(isValidVpa("ravi@")).toBe(false);
    expect(isValidVpa("@ybl")).toBe(false);
    expect(isValidVpa("ra vi@ybl")).toBe(false);
    expect(isValidVpa("ravi@ybl&am=1")).toBe(false);
  });
});

describe("formatUpiAmount", () => {
  it("always uses two decimals", () => {
    expect(formatUpiAmount(15000)).toBe("15000.00");
    expect(formatUpiAmount(199.5)).toBe("199.50");
    expect(formatUpiAmount(0.105)).toBe("0.11");
  });
  it("rejects non-positive amounts", () => {
    expect(() => formatUpiAmount(0)).toThrow();
    expect(() => formatUpiAmount(-5)).toThrow();
    expect(() => formatUpiAmount(Number.NaN)).toThrow();
  });
});

describe("buildUpiLink", () => {
  it("builds the NPCI upi://pay URI", () => {
    expect(buildUpiLink({ vpa: "ravi@ybl", name: "Ravi", amount: 15000, note: "Rent 2026-11" })).toBe(
      "upi://pay?pa=ravi%40ybl&pn=Ravi&am=15000.00&cu=INR&tn=Rent%202026-11",
    );
  });
  it("URL-encodes names and notes, including RFC 3986 reserved chars", () => {
    const link = buildUpiLink({
      vpa: "a.b@okaxis",
      name: "Asha & Sons (Pune)",
      amount: 1,
      note: "Flat #3, rent! 'Nov'*",
    });
    expect(link).toContain("pn=Asha%20%26%20Sons%20%28Pune%29");
    expect(link).toContain("tn=Flat%20%233%2C%20rent%21%20%27Nov%27%2A");
    // No raw separators leak into values.
    const query = link.split("?")[1];
    expect(query.split("&")).toHaveLength(5);
  });
  it("handles non-ASCII names", () => {
    expect(buildUpiLink({ vpa: "x@ybl", name: "रवि", amount: 10 })).toContain(
      `pn=${encodeURIComponent("रवि")}`,
    );
  });
  it("omits an empty note and defaults an empty name", () => {
    const link = buildUpiLink({ vpa: "x@ybl", name: "  ", amount: 10, note: "  " });
    expect(link).toBe("upi://pay?pa=x%40ybl&pn=Landlord&am=10.00&cu=INR");
  });
  it("truncates long notes to 80 chars", () => {
    const link = buildUpiLink({ vpa: "x@ybl", name: "A", amount: 10, note: "n".repeat(200) });
    expect(link.endsWith(`tn=${"n".repeat(80)}`)).toBe(true);
  });
  it("rejects an invalid VPA", () => {
    expect(() => buildUpiLink({ vpa: "not-a-vpa", name: "A", amount: 1 })).toThrow();
  });
});

describe("rentNote", () => {
  it("formats and caps", () => {
    expect(rentNote("2026-11", "Flat 302")).toBe("Rent 2026-11 Flat 302");
    expect(rentNote("2026-11").length).toBeLessThanOrEqual(80);
  });
});
