import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { JurisdictionsCard } from "../../app/s/[searchId]/homes/[homeId]/jurisdictions-card";
import { emptyFacts, newLookup } from "../../lib/jurisdictions/model";
import { jurisdictionsCopy as copy } from "../../lib/copy/jurisdictions";
import { lookupAddress } from "../../lib/jurisdictions/census";
import { geographyFixture, publicAddress } from "./fixtures";
import { prepareTestDb } from "../helpers/db";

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


describe("docs/specs/deal-model.md — repair failure isolation", () => {
  beforeAll(prepareTestDb);
  it("renders the saved home with missing facts when detail repair throws and logs only sanitized fields", async () => {
    const { resetApp, insertUser } = await import("../helpers/db");
    const { createSearch } = await import("../../lib/searches/create-search");
    const { saveHome } = await import("../../lib/homes/commands");
    const { signIn } = await import("../helpers/session");
    const resolver = await import("../../lib/jurisdictions/resolve-home");
    const { default: HomeDetailPage } = await import("../../app/s/[searchId]/homes/[homeId]/page");
    const { mailer } = await resetApp();
    const actor = (await insertUser("repair-throws@example.com")).id;
    const search = await createSearch(actor, "Repair throws");
    if (!search.ok) throw new Error("search");
    const saved = await saveHome(actor, search.searchId, { url: "https://example.com/repair-throws", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    await signIn("repair-throws@example.com", mailer);
    const repair = vi.spyOn(resolver, "resolveHome").mockRejectedValueOnce(new Error("private repair exception"));
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const html = renderToStaticMarkup(await HomeDetailPage({ params: Promise.resolve({ searchId: search.searchId, homeId: saved.homeId }), searchParams: Promise.resolve({}) }));
      expect(html).toContain(publicAddress.addressLine);
      expect(html).toContain(copy.missing);
      expect(html).toContain(copy.ask);
      expect(html).not.toContain("private repair exception");
      expect(log).toHaveBeenCalledOnce();
      expect(JSON.parse(log.mock.calls[0][0])).toEqual({ homeId: saved.homeId, status: "unavailable", elapsedMs: expect.any(Number), errorCode: "internal" });
    } finally { repair.mockRestore(); log.mockRestore(); }
  });
});
