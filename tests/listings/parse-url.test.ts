import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { listingRecognition, parseListingUrl } from "../../lib/listings/parse-url";

const fixtures: {
  input: string;
  source?: "zillow" | "redfin" | "realtor" | "other";
  sourceListingId?: string | null;
  canonicalUrl?: string;
  displayHost?: string;
  code?: "invalid_url" | "https_required" | "host_not_allowed";
}[] = [
  {
    input:
      "https://www.zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid/?utm_source=ios#details",
    source: "zillow",
    sourceListingId: "15067794",
    canonicalUrl: "https://zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid",
    displayHost: "zillow.com",
  },
  {
    input: "https://www.zillow.com/homedetails/somewhere/123/?zpid=15067794",
    source: "zillow",
    sourceListingId: "15067794",
    canonicalUrl: "https://zillow.com/homedetails/somewhere/123?zpid=15067794",
    displayHost: "zillow.com",
  },
  {
    input: "https://www.zillow.com/homedetails/215-Valley-St/15067794_ZPID/",
    source: "zillow",
    sourceListingId: "15067794",
    canonicalUrl: "https://zillow.com/homedetails/215-Valley-St/15067794_ZPID",
    displayHost: "zillow.com",
  },
  {
    input: "https://www.redfin.com/CA/San-Francisco/215-Valley-St-94131/home/593239?utm_source=ios",
    source: "redfin",
    sourceListingId: "593239",
    canonicalUrl: "https://redfin.com/CA/San-Francisco/215-Valley-St-94131/home/593239",
    displayHost: "redfin.com",
  },
  {
    input: "https://www.redfin.com/CA/San-Francisco/94131",
    source: "redfin",
    sourceListingId: null,
    canonicalUrl: "https://redfin.com/CA/San-Francisco/94131",
    displayHost: "redfin.com",
  },
  {
    input:
      "https://www.realtor.com/realestateandhomes-detail/215-Valley-St_San-Francisco_CA_94131_M12345-67890",
    source: "realtor",
    sourceListingId: "M12345-67890",
    canonicalUrl:
      "https://realtor.com/realestateandhomes-detail/215-Valley-St_San-Francisco_CA_94131_M12345-67890",
    displayHost: "realtor.com",
  },
  {
    input: "https://www.example.com/listing/42",
    source: "other",
    sourceListingId: null,
    canonicalUrl: "https://example.com/listing/42",
    displayHost: "example.com",
  },
  {
    input: "https://example.com:8443/listing/42",
    source: "other",
    sourceListingId: null,
    canonicalUrl: "https://example.com:8443/listing/42",
    displayHost: "example.com:8443",
  },
  {
    input: "https://example.com:443/listing/42",
    source: "other",
    sourceListingId: null,
    canonicalUrl: "https://example.com/listing/42",
    displayHost: "example.com",
  },
  {
    input: "https://zillow.com.evil.example/homedetails/1_zpid/",
    source: "other",
    sourceListingId: null,
    canonicalUrl: "https://zillow.com.evil.example/homedetails/1_zpid",
    displayHost: "zillow.com.evil.example",
  },
  { input: "http://www.zillow.com/homedetails/1_zpid/", code: "https_required" },
  { input: "https://user:pass@zillow.com/homedetails/1_zpid/", code: "invalid_url" },
  { input: "https://127.0.0.1/secret", code: "host_not_allowed" },
  { input: "https://localhost/homedetails/1_zpid/", code: "host_not_allowed" },
];

describe("docs/specs/shared-search.md", () => {
  it("parses every URL fixture, including a non-default port and port 443", () => {
    expect(fixtures).toHaveLength(14);
    for (const fixture of fixtures) {
      const result = parseListingUrl(fixture.input);
      expect(result).not.toBeInstanceOf(Promise);
      if (fixture.code) {
        expect(result, fixture.input).toEqual({ ok: false, code: fixture.code });
        continue;
      }
      expect(result, fixture.input).toEqual({
        ok: true,
        source: fixture.source,
        sourceListingId: fixture.sourceListingId,
        canonicalUrl: fixture.canonicalUrl,
        displayHost: fixture.displayHost,
      });
    }
  });

  it("drops tracking params, sorts the rest, and does not lowercase the path", () => {
    expect(parseListingUrl("https://www.Example.com/List/A/?b=2&a=1&utm_source=ios&FBCLID=z&gclid=q")).toEqual({
      ok: true,
      source: "other",
      sourceListingId: null,
      canonicalUrl: "https://example.com/List/A?a=1&b=2",
      displayHost: "example.com",
    });
  });

  it("keeps a known portal when the port is not 443 and still labels it with the portal host", () => {
    expect(parseListingUrl("https://www.zillow.com:8443/homedetails/9_zpid/")).toMatchObject({
      ok: true,
      source: "zillow",
      sourceListingId: "9",
      canonicalUrl: "https://zillow.com:8443/homedetails/9_zpid",
      displayHost: "zillow.com",
    });
  });

  it("treats an id longer than 64 characters as missing and still keeps the source", () => {
    const id = "1".repeat(65);
    const result = parseListingUrl(`https://www.zillow.com/homedetails/${id}_zpid/`);
    expect(result).toMatchObject({ ok: true, source: "zillow", sourceListingId: null });
  });

  it("lets the pathname zpid win over the query", () => {
    expect(
      parseListingUrl("https://www.zillow.com/homedetails/15_zpid/?zpid=99"),
    ).toMatchObject({ ok: true, source: "zillow", sourceListingId: "15" });
  });

  it("rejects empty input, overlong input, non-https protocols, and local names", () => {
    expect(parseListingUrl("  ")).toEqual({ ok: false, code: "invalid_url" });
    expect(parseListingUrl(`https://example.com/${"a".repeat(2000)}`)).toEqual({
      ok: false,
      code: "invalid_url",
    });
    expect(parseListingUrl("ftp://example.com/listing")).toEqual({ ok: false, code: "invalid_url" });
    expect(parseListingUrl("https://[::1]/secret")).toEqual({ ok: false, code: "host_not_allowed" });
    expect(parseListingUrl("https://printer.local/listing")).toEqual({ ok: false, code: "host_not_allowed" });
    expect(parseListingUrl("https://localhost.localdomain/listing")).toEqual({
      ok: false,
      code: "host_not_allowed",
    });
    expect(parseListingUrl("https://localhost./x")).toEqual({ ok: false, code: "host_not_allowed" });
    expect(parseListingUrl("https://printer.local./listing")).toEqual({ ok: false, code: "host_not_allowed" });
  });

  it("does not call fetch", () => {
    const original = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("fetch called");
    };
    try {
      expect(() => parseListingUrl("https://www.zillow.com/homedetails/1_zpid/")).not.toThrow();
      expect(parseListingUrl("https://www.zillow.com/homedetails/1_zpid/")).toMatchObject({
        ok: true,
        source: "zillow",
        sourceListingId: "1",
      });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("does not contain a fetch call or an HTTP client import", () => {
    const source = readFileSync(new URL("../../lib/listings/parse-url.ts", import.meta.url), "utf8");
    expect(source).not.toContain("fetch(");
    expect(source).not.toContain("undici");
    expect(source).not.toContain("axios");
    expect(source).not.toMatch(/from\s+["']node:https?["']/);
    expect(source).not.toMatch(/from\s+["']https?["']/);
  });

  it("shows the source and id after a successful parse", () => {
    expect(
      listingRecognition(
        "https://www.zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid/",
      ),
    ).toBe("Zillow · 15067794");
    expect(listingRecognition("https://www.zillow.com/homedetails/somewhere/123/")).toBe(
      "Zillow · listing id not recognized",
    );
    expect(listingRecognition("https://www.redfin.com/CA/San-Francisco/94131")).toBe(
      "Redfin · listing id not recognized",
    );
    expect(
      listingRecognition(
        "https://www.realtor.com/realestateandhomes-detail/215-Valley-St_San-Francisco_CA_94131_M12345-67890",
      ),
    ).toBe("Realtor.com · M12345-67890");
    expect(listingRecognition("https://www.example.com/listing/42")).toBe("Link only · example.com");
    expect(listingRecognition("https://example.com:8443/listing/42")).toBe("Link only · example.com:8443");
    expect(listingRecognition("http://www.zillow.com/homedetails/1_zpid/")).toBeNull();
    expect(listingRecognition("")).toBeNull();
  });
});
