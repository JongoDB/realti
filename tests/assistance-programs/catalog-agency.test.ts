import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistanceReference } from "@/components/realti/plan/assistance-reference";
import { parseAssistanceCatalog } from "@/lib/assistance-programs/catalog";
import { projectAssistanceReference } from "@/lib/assistance-programs/reference";

describe("docs/specs/cash-to-close.md — national catalog reference labels", () => {
  it("uses the reviewed publisher for a county-only catalog without inventing PHFA", () => {
    const raw = parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
    const row = { ...raw.countyLimits[0], countyFips: "48001", name: "Anderson", purchasePriceLimitCents: 100_00, incomeLimitOneTwoCents: 200_00, incomeLimitThreePlusCents: 300_00,
      qualifications: ["Synthetic reference fixture only, not current Texas criteria."],
      sources: [{ ...raw.countyLimits[0].sources[0], rulesSourceId: "tx.reference.only", url: "https://agency.example.gov/reference", publisher: "Texas reference agency", locator: "Synthetic county table", sourcePeriod: "Synthetic fixture", mirrorGroup: null }] };
    const catalog = parseAssistanceCatalog({ schemaVersion: 1, release: 1, state: "TX", records: [], countyLimits: [row] });
    const view = projectAssistanceReference({ catalog, state: "TX", countyFips: "48001", hasHome: true, now: new Date("2026-11-26T13:00:00Z"), automationEnabled: false });
    expect(view.agencyLabel).toBe("Texas reference agency");
    const html = renderToStaticMarkup(createElement(AssistanceReference, { view }));
    expect(html).toContain("Confirm with a Texas reference agency participating lender");
    expect(html).not.toContain("PHFA");
  });
});

it("selects public geographic scope from current CORE identifiers without applicant attributes", () => {
  const raw = parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
  const record = { ...raw.records[0], id: "tx.fixture.reference", name: "Synthetic geographic reference", agencyLabel: "Texas reference agency",
    scope: { state: "TX", countyFips: "48001", placeGeoid: "4801000" },
    sources: [{ ...raw.records[0].sources[0], rulesSourceId: "tx.reference.only", url: "https://agency.example.gov/reference", publisher: "Texas reference agency", locator: "Synthetic reference", mirrorGroup: null }] };
  const catalog = parseAssistanceCatalog({ schemaVersion: 1, release: 1, state: "TX", records: [record], countyLimits: [] });
  const input = { catalog, state: "TX", countyFips: "48001", hasHome: true, now: new Date("2026-11-26T13:00:00Z"), automationEnabled: false, geography: { placeGeoid: "4801000" } };
  expect(projectAssistanceReference(input).programs.map(program => program.id)).toEqual(["tx.fixture.reference"]);
  expect(projectAssistanceReference({ ...input, geography: { placeGeoid: "4802000" } }).programs).toEqual([]);
  expect(projectAssistanceReference({ ...input, geography: { placeGeoid: null } }).programs).toEqual([]);
});
