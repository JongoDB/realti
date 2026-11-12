import { describe, expect, it } from "vitest";
import { propertyFactsEngineCopy as copy } from "../../lib/copy/property-facts";

describe("docs/specs/property-facts.md — hazard units and universal radon note", () => {
  it.each([
    [0, "Modeled building loss in this tract: about $0 per $100,000 of building value per year"],
    [0.0000001, "Modeled building loss in this tract: less than $1 per $100,000 of building value per year"],
    [0.00000999, "Modeled building loss in this tract: less than $1 per $100,000 of building value per year"],
    [0.00001, "Modeled building loss in this tract: about $1 per $100,000 of building value per year"],
    [0.00042639338781984775, "Modeled building loss in this tract: about $43 per $100,000 of building value per year"],
  ] as const)("formats the dimensionless building rate %s as annual dollars per $100,000", (value, expected) => {
    expect(copy.nri(value)).toBe(expected);
    expect(copy.notes.nri).toContain("Not a prediction");
    expect(copy.notes.nri).toContain("premium or a valuation");
  });
  it.each([1, 2, 3])("testing is recommended in zone %s, with inspector follow-up", zone => {
    expect(copy.radon(zone, "Example County")).toBe(`Modeled radon potential: Zone ${zone} in Example County.`);
    expect(copy.followUps.radon).toBe("Ask your inspector. EPA recommends testing every home for radon, in every zone.");
  });
});
