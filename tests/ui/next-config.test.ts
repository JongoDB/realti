import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("docs/specs/ui-overhaul.md § Testing", () => {
  // The dev "N" badge sits over the phone tab bar's Homes tab in e2e runs and screenshots.
  it("turns off the dev indicator", () => {
    expect(nextConfig.devIndicators).toBe(false);
  });
});
