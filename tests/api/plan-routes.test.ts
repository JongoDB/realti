import { describe, expect, it } from "vitest";
import { normalizeRoute } from "../../lib/observability/routes";

describe("docs/specs/native-apps.md 99d route privacy", () => {
  it("normalizes every Plan API route without exposing identifiers or query tokens", () => {
    const base = "/api/v1/searches/PRIVATE_SEARCH/plan";
    const template = "/api/v1/searches/[searchId]/plan";
    for (const tail of ["", "/steps/PRIVATE_STEP", "/steps/PRIVATE_STEP/transition", "/steps/PRIVATE_STEP/date-confirmation", "/steps/PRIVATE_STEP/removal"]) {
      const expected = template + tail.replace("PRIVATE_STEP", "[stepId]");
      expect(normalizeRoute(`https://realti.test${base}${tail}?expectedVersion=PRIVATE_TOKEN#PRIVATE_FRAGMENT`)).toBe(expected);
    }
    expect(normalizeRoute(`${base}/unknown/PRIVATE_STEP`)).toBeUndefined();
  });
});
