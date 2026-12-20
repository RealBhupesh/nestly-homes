import { describe, expect, it } from "vitest";
import { distanceKm, matchesSavedSearch, type MatchableListing } from "@/lib/saved-search-match";

const base: MatchableListing = {
  title: "2BHK near Kothrud depot",
  city: "Pune",
  address_line: "Paud Road, Kothrud",
  price_amount: 22000,
  mode: "rent",
  property_type: "apartment",
  furnishing: "semi",
  bedrooms: 2,
  latitude: 18.5074,
  longitude: 73.8077,
};

describe("matchesSavedSearch", () => {
  it("matches with empty params (defaults to rent)", () => {
    expect(matchesSavedSearch(base, {})).toBe(true);
    expect(matchesSavedSearch({ ...base, mode: "sale" }, {})).toBe(false);
  });
  it("applies min/max price and beds", () => {
    expect(matchesSavedSearch(base, { min: 25000 })).toBe(false);
    expect(matchesSavedSearch(base, { max: 20000 })).toBe(false);
    expect(matchesSavedSearch(base, { min: 20000, max: 25000 })).toBe(true);
    expect(matchesSavedSearch(base, { beds: 3 })).toBe(false);
    expect(matchesSavedSearch(base, { beds: 2 })).toBe(true);
  });
  it("supports comma type lists and legacy flat", () => {
    expect(matchesSavedSearch(base, { type: "room,pg" })).toBe(false);
    expect(matchesSavedSearch(base, { type: "room,apartment" })).toBe(true);
    expect(matchesSavedSearch(base, { type: "flat" })).toBe(true);
  });
  it("uses the place pin + radius instead of the text query", () => {
    const near = { lat: 18.51, lng: 73.81, label: "Kothrud", q: "something else" };
    expect(matchesSavedSearch(base, near)).toBe(true);
    expect(matchesSavedSearch(base, { lat: 18.59, lng: 73.74, radius: 3 })).toBe(false);
    expect(matchesSavedSearch({ ...base, latitude: null }, near)).toBe(false);
  });
  it("text query matches title/address", () => {
    expect(matchesSavedSearch(base, { q: "kothrud" })).toBe(true);
    expect(matchesSavedSearch(base, { q: "baner" })).toBe(false);
  });
});

describe("distanceKm", () => {
  it("is roughly right for Pune distances", () => {
    const d = distanceKm({ lat: 18.5204, lng: 73.8567 }, { lat: 18.5913, lng: 73.7389 });
    expect(d).toBeGreaterThan(13);
    expect(d).toBeLessThan(15);
  });
});
