import { describe, expect, it } from "vitest";
import {
  draftToListingRow,
  parseAmount,
  parseAvailableFrom,
  parseListingMessage,
  sanitizeAiDraft,
} from "@/lib/listing-import";

const now = new Date(2026, 10, 28); // 28 Nov 2026 (local)

describe("parseAmount", () => {
  it("handles k / lakh / commas", () => {
    expect(parseAmount("25k")).toBe(25000);
    expect(parseAmount("25,000")).toBe(25000);
    expect(parseAmount("1.2 lakh")).toBe(120000);
    expect(parseAmount("1 L")).toBe(100000);
    expect(parseAmount("1.5cr")).toBe(15000000);
    expect(parseAmount("abc")).toBeNull();
  });
});

describe("parseListingMessage", () => {
  it("extracts rent, deposit, BHK, furnishing, locality and amenities", () => {
    const d = parseListingMessage(
      `🏠 2BHK semi furnished flat for rent in Baner
Rent: 28k/month
Deposit: 1 lakh
1050 sqft, 2 bathrooms, covered parking, lift, power backup
Available from 1st Dec
Call 98765 43210`,
      now,
    );
    expect(d.mode).toBe("rent");
    expect(d.property_type).toBe("apartment");
    expect(d.bedrooms).toBe(2);
    expect(d.bathrooms).toBe(2);
    expect(d.furnishing).toBe("semi");
    expect(d.price_amount).toBe(28000);
    expect(d.deposit_amount).toBe(100000);
    expect(d.area_sqft).toBe(1050);
    expect(d.locality).toBe("Baner");
    expect(d.city).toBe("Pune");
    expect(d.amenities).toEqual(expect.arrayContaining(["Parking", "Lift", "Power backup"]));
    expect(d.available_from).toBe("2026-12-01");
    expect(d.contact_phone).toBe("+919876543210");
    expect(d.title).toBe("Semi-furnished 2BHK in Baner");
  });

  it("detects PGs and month-based deposits", () => {
    const d = parseListingMessage(
      "Boys PG available near Hinjewadi phase 1. Rs 9000 rent per bed, 2 months deposit. Wifi, food, AC rooms. Immediate",
      now,
    );
    expect(d.property_type).toBe("pg");
    expect(d.price_amount).toBe(9000);
    expect(d.deposit_amount).toBe(18000);
    expect(d.locality).toBe("Hinjewadi");
    expect(d.amenities).toEqual(expect.arrayContaining(["Wi-Fi", "AC"]));
    expect(d.available_from).toBe("2026-11-28");
  });

  it("does not invent values it can't find", () => {
    const d = parseListingMessage("Nice place, DM for details", now);
    expect(d.price_amount).toBe(0);
    expect(d.deposit_amount).toBeNull();
    expect(d.area_sqft).toBeNull();
    expect(d.available_from).toBeNull();
    expect(d.amenities).toEqual([]);
  });
});

describe("parseAvailableFrom", () => {
  it("rolls past months over to next year", () => {
    expect(parseAvailableFrom("available from 5 Jan", now)).toBe("2027-01-05");
    expect(parseAvailableFrom("available from 10/12/2026", now)).toBe("2026-12-10");
  });
});

describe("sanitizeAiDraft", () => {
  it("clamps model output and falls back per field", () => {
    const fb = parseListingMessage("2bhk in Wakad rent 20k", now);
    const d = sanitizeAiDraft(
      {
        title: "Lovely 2BHK",
        property_type: "castle",
        bedrooms: 99,
        price_amount: "22k",
        amenities: ["Wi-Fi", "Helipad"],
        available_from: "next week",
      },
      fb,
    );
    expect(d.title).toBe("Lovely 2BHK");
    expect(d.property_type).toBe("apartment");
    expect(d.bedrooms).toBe(20);
    expect(d.price_amount).toBe(22000);
    expect(d.amenities).toEqual(["Wi-Fi"]);
    expect(d.available_from).toBeNull();
    expect(d.locality).toBe("Wakad");
  });
});

describe("draftToListingRow", () => {
  it("always produces a draft with a usable address", () => {
    const row = draftToListingRow(parseListingMessage("1RK in Sus, rent 8000", now), "u1");
    expect(row.status).toBe("draft");
    expect(row.owner_id).toBe("u1");
    expect(row.property_type).toBe("studio");
    expect(row.address_line).toBe("Sus, Pune");
  });
});
