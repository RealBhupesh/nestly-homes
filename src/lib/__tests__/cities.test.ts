import { describe, expect, it } from "vitest";
import {
  CITIES,
  assignNeighbourhood,
  cityFor,
  getCity,
  getMetroStation,
  getNearDestination,
  getNeighbourhood,
  inBBox,
  launchedCities,
  nearbyNeighbourhoods,
} from "@/lib/cities";

describe("cities data integrity", () => {
  it("has unique city slugs and only Pune launched", () => {
    const slugs = CITIES.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(launchedCities().map((c) => c.slug)).toEqual(["pune"]);
  });

  it("has globally unique neighbourhood, near and metro slugs", () => {
    const areas = CITIES.flatMap((c) => c.neighbourhoods.map((a) => a.slug));
    const near = CITIES.flatMap((c) => c.near.map((n) => n.slug));
    const metro = CITIES.flatMap((c) => c.metro.map((m) => m.id));
    for (const list of [areas, near, metro]) expect(new Set(list).size).toBe(list.length);
    for (const s of [...areas, ...near, ...metro]) expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("keeps every coordinate inside its city's bbox and centre", () => {
    for (const c of CITIES) {
      expect(inBBox(c.centre, c.bbox)).toBe(true);
      for (const p of [...c.neighbourhoods, ...c.near, ...c.metro]) {
        expect(inBBox(p, c.bbox), `${p.name} outside ${c.name}`).toBe(true);
      }
    }
  });

  it("references valid cities, areas and metro stations", () => {
    for (const c of CITIES) {
      for (const a of c.neighbourhoods) {
        expect(a.citySlug).toBe(c.slug);
        expect(a.radiusKm).toBeGreaterThan(0);
        expect(a.radiusKm).toBeLessThanOrEqual(5);
        for (const id of a.metro) expect(getMetroStation(id)?.citySlug).toBe(c.slug);
      }
      for (const n of c.near) {
        expect(n.citySlug).toBe(c.slug);
        expect(getNeighbourhood(n.area)?.city.slug).toBe(c.slug);
      }
    }
  });

  it("gives launched cities full guides", () => {
    const pune = getCity("pune")!;
    expect(pune.neighbourhoods.length).toBeGreaterThanOrEqual(20);
    expect(pune.near.length).toBeGreaterThanOrEqual(12);
    for (const a of pune.neighbourhoods) {
      expect(a.description.length).toBeGreaterThan(60);
      expect(a.description).not.toMatch(/₹|\brs\.?\s?\d/i); // no invented rent figures
    }
    // Two metro lines with Civil Court as the interchange.
    expect(getMetroStation("civil-court")?.lines.length).toBe(2);
    expect(pune.metro.some((m) => m.id === "pcmc")).toBe(true);
    expect(pune.metro.some((m) => m.id === "ramwadi")).toBe(true);
  });
});

describe("lookups", () => {
  it("finds areas and destinations by slug", () => {
    expect(getNeighbourhood("kothrud")?.area.name).toBe("Kothrud");
    expect(getNearDestination("coep")?.dest.kind).toBe("college");
    expect(getNeighbourhood("nope")).toBeUndefined();
  });

  it("returns nearby areas nearest first, excluding itself", () => {
    const k = getNeighbourhood("kothrud")!.area;
    const near = nearbyNeighbourhoods(k, 3);
    expect(near).toHaveLength(3);
    expect(near.map((a) => a.slug)).not.toContain("kothrud");
    expect(near.map((a) => a.slug)).toContain("erandwane");
  });

  it("resolves the city from coordinates or text", () => {
    expect(cityFor({ lat: 18.52, lng: 73.85 })?.slug).toBe("pune");
    expect(cityFor({ city: "Bangalore" })?.slug).toBe("bengaluru");
    expect(cityFor({ city: "Pimpri-Chinchwad" })?.slug).toBe("pune");
    expect(cityFor({ city: "Nagpur" })).toBeUndefined();
  });
});

describe("assignNeighbourhood", () => {
  const pune = getCity("pune")!;
  it("uses coordinates when available", () => {
    expect(assignNeighbourhood(pune, { lat: 18.5074, lng: 73.8077 })?.slug).toBe("kothrud");
    expect(assignNeighbourhood(pune, { lat: 18.5913, lng: 73.7389 })?.slug).toBe("hinjewadi");
  });
  it("falls back to whole-word address matching", () => {
    expect(
      assignNeighbourhood(pune, { address: "12, Sai Heights, Baner Road, Baner, Pune" })?.slug,
    ).toBe("baner");
    expect(assignNeighbourhood(pune, { address: "Lane 6, Koregaon Park" })?.slug).toBe(
      "koregaon-park",
    );
    expect(assignNeighbourhood(pune, { address: "Bannerghatta" })).toBeUndefined();
    expect(assignNeighbourhood(pune, { address: "" })).toBeUndefined();
  });
  it("returns undefined far outside every area", () => {
    expect(assignNeighbourhood(pune, { lat: 18.41, lng: 74.04 })).toBeUndefined();
  });
});
