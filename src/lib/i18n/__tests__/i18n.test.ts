import { describe, expect, it } from "vitest";
import {
  createTranslator,
  detectLocale,
  interpolate,
  lookup,
  matchLocale,
  translate,
} from "../core";
import { formatCurrency, formatNumber } from "../format";
import { en } from "../en";
import { hi } from "../hi";
import { mr } from "../mr";

const dicts = { en, hi, mr };

function keys(o: unknown, prefix = ""): string[] {
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

describe("interpolate", () => {
  it("replaces {vars}", () => {
    expect(interpolate("{count} BHK in {area}", { count: 2, area: "Baner" })).toBe(
      "2 BHK in Baner",
    );
  });
  it("leaves unknown or nullish vars visible", () => {
    expect(interpolate("Hi {name}", {})).toBe("Hi {name}");
    expect(interpolate("Hi {name}", { name: null })).toBe("Hi {name}");
  });
  it("handles zero and repeated vars", () => {
    expect(interpolate("{n}/{n}", { n: 0 })).toBe("0/0");
  });
});

describe("translate", () => {
  it("returns the locale string", () => {
    expect(translate(dicts, "hi", "nav.search")).toBe("घर खोजें");
    expect(translate(dicts, "mr", "units.bhk", { count: 3 })).toBe("3 BHK");
  });
  it("falls back to English when the locale string is missing or empty", () => {
    const partial = { en, hi: { nav: { search: "" } } };
    expect(translate(partial, "hi", "nav.search")).toBe("Search homes");
    expect(translate(partial, "hi", "nav.home")).toBe("Home");
  });
  it("falls back to the key when nobody has it", () => {
    expect(translate(dicts, "hi", "nope.missing")).toBe("nope.missing");
  });
  it("does not resolve non-leaf keys", () => {
    expect(lookup(en, "nav")).toBeUndefined();
  });
  it("createTranslator binds a locale", () => {
    const t = createTranslator(dicts, "mr");
    expect(t("search.resultsIn", { count: 12, area: "कोथरूड" })).toBe("कोथरूड मध्ये 12 घरे");
  });
});

describe("dictionaries", () => {
  it("hi and mr have exactly the English keys, all non-empty", () => {
    const enKeys = keys(en).sort();
    for (const d of [hi, mr]) {
      expect(keys(d).sort()).toEqual(enKeys);
      for (const k of enKeys) expect(lookup(d, k)?.trim()).toBeTruthy();
    }
  });
  it("keeps placeholders consistent across locales", () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const k of keys(en)) {
      expect(ph(lookup(hi, k)!), `hi ${k}`).toBe(ph(lookup(en, k)!));
      expect(ph(lookup(mr, k)!), `mr ${k}`).toBe(ph(lookup(en, k)!));
    }
  });
  it("never translates the brand", () => {
    expect(hi.common.appName).toBe("Nestly");
    expect(mr.common.appName).toBe("Nestly");
  });
});

describe("locale detection", () => {
  it("prefers a saved locale, then browser languages, then en", () => {
    expect(detectLocale("mr", ["hi-IN"])).toBe("mr");
    expect(detectLocale(null, ["en-GB", "hi"])).toBe("en");
    expect(detectLocale("xx", ["fr-FR", "hi-IN"])).toBe("hi");
    expect(detectLocale(null, ["fr"])).toBe("en");
    expect(matchLocale("mr_IN")).toBe("mr");
  });
});

describe("formatting", () => {
  it("uses Indian grouping and Latin digits", () => {
    expect(formatNumber(1250000, "en")).toBe("12,50,000");
    expect(formatNumber(1250000, "mr")).toBe("12,50,000");
  });
  it("formats rupees", () => {
    expect(formatCurrency(25000, "en")).toBe("₹25,000");
    expect(formatCurrency(4500000, "en", { compact: true })).toBe("₹45L");
    expect(formatCurrency(25000000, "hi", { compact: true })).toBe("₹2.5 करोड़");
    expect(formatCurrency(150000, "mr", { compact: true })).toBe("₹1.5 लाख");
  });
});
