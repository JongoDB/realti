import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JurisdictionsCard } from "../../app/s/[searchId]/homes/[homeId]/jurisdictions-card";
import { emptyFacts, newLookup } from "../../lib/jurisdictions/model";
import { jurisdictionsCopy as copy } from "../../lib/copy/jurisdictions";
import { lookupAddress } from "../../lib/jurisdictions/census";
import { geographyFixture, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md — jurisdiction detail copy", () => {
  it("shows Unified plus a single extra split district without a missing-companion warning", async () => {
    const body = geographyFixture();
    body.result.addressMatches[0].geographies["Elementary School Districts"] = [{ GEOID: "4200001", NAME: "Extra elementary" }];
    const resolved = await lookupAddress(publicAddress, { fetchImpl: async () => Response.json(body) });
    const html = renderToStaticMarkup(JurisdictionsCard({ value: { ...resolved.facts, lookup: resolved.lookup } }));
    expect(html).toContain(copy.unified);
    expect(html).toContain(copy.elementary);
    expect(html).not.toContain(copy.secondary);
    expect(html).not.toContain(copy.missing);
    expect(html).not.toContain(copy.ask);
  });
  it("distinguishes unavailable Place from successful non-place and never shows a leased spinner", () => {
    const html = renderToStaticMarkup(JurisdictionsCard({ value: { ...emptyFacts, lookup: { ...newLookup(0), status: "pending" } } }));
    expect(html.match(/Not on file/g)).toHaveLength(6);
    expect(html).not.toContain(copy.notInPlace);
    expect(html).toContain(copy.ask);
    expect(html).not.toContain(copy.source);
  });
});
