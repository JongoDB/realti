import { describe, expect, it } from "vitest";
import { userProvenance } from "../../lib/homes/dto";

describe("docs/specs/listing-feed.md · RLT-82a-2 hidden listing photos", () => {
  const zillow = { source: "zillow", imageUrl: "https://photos.zillowstatic.com/fp/a.jpg", listingPhotoUrls: ["https://photos.zillowstatic.com/fp/a.jpg"] };
  it("is true only when stored listing photos are hidden by their site's display switch", async () => {
    const { listingPhotosHidden } = await import("../../lib/homes/dto");
    expect(listingPhotosHidden(zillow, new Set(["zillow"]))).toBe(true);
    expect(listingPhotosHidden(zillow, new Set())).toBe(false);
    expect(listingPhotosHidden({ source: "zillow", imageUrl: null, listingPhotoUrls: null }, new Set(["zillow"]))).toBe(false);
    expect(listingPhotosHidden({ ...zillow, source: "redfin" }, new Set(["zillow"]))).toBe(false);
  });
});

describe("docs/specs/ci-hardening.md · RLT-32 provenance DTO", () => {
  it("exposes recognized user/listing values without inventing missing or historical sources", () => {
    const stored = {
      price_cents: "listing", beds: "user", "traits.stories": "listing", "traits.fenced": "user",
      city: "unknown_historical", state: { source: "feed", asOf: "old" }, zip: null,
    };
    const before = JSON.stringify(stored);
    expect(userProvenance(stored)).toEqual({ price_cents: "listing", beds: "user", "traits.stories": "listing", "traits.fenced": "user" });
    expect(JSON.stringify(stored)).toBe(before);
  });

  it.each([undefined, null, [], "listing", 1])("malformed historical provenance stays absent (%#)", value => {
    expect(userProvenance(value)).toEqual({});
  });

  it("copies only own source values, safely including unusual historical keys", () => {
    const stored = JSON.parse('{"__proto__":"listing","constructor":"user","city":"listing"}');
    Object.setPrototypeOf(stored, { beds: "user" });
    const result = userProvenance(stored);
    expect(Object.hasOwn(result, "beds")).toBe(false);
    expect(Object.hasOwn(result, "__proto__")).toBe(true);
    expect(result.city).toBe("listing");
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });
});
