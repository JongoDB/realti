import { describe, expect, it } from "vitest";
import { statePackSchema, type Period } from "@/lib/state-rules/model";
import { calculatePeriod, countingConventionSchema, propertyZone, toCoreFields } from "@/lib/state-rules/periods";
import { citation, confirmed, paPack, period } from "../fixtures/state-packs/builders";

function setup() {
  const p = paPack();
  p.countyTimeZones = [{ countyFips: "42003", zones: ["America/New_York"], citations: [citation] }, { countyFips: "42001", zones: ["America/New_York", "America/Chicago"], citations: [citation] }];
  p.calendars.push({ calendarId: "fixture-holidays", version: 1, weekendDays: [0, 6], holidays: [{ date: "2026-11-11", name: "Synthetic closure" }], coverageStart: "2026-01-01", coverageEnd: "2026-12-31", citations: [citation] });
  return statePackSchema.parse(p);
}
const facts = (on: string) => ({ "events.contractEffective": confirmed({ on, at: null, zone: null }), "home.countyFips": confirmed("42003", "census") });
const businessPeriod = (): Period => ({ ...period(), count: "business", calendarId: "fixture-holidays", calendarVersion: 1 });
describe("docs/specs/state-rules.md: period/calendar/convention", () => {
  it.each([[false, "2026-11-09"], [true, "2026-11-08"]])("calendar anchor inclusion %s", (includeAnchor, expected) => {
    expect(calculatePeriod(setup(), { ...period(), includeAnchor }, facts("2026-11-04")).on).toBe(expected);
  });
  it("business count skips its explicit holiday and weekends; before subtracts", () => {
    expect(calculatePeriod(setup(), businessPeriod(), facts("2026-11-06")).on).toBe("2026-11-16");
    expect(calculatePeriod(setup(), { ...businessPeriod(), offset: { days: 2, direction: "before" } }, facts("2026-11-12")).on).toBe("2026-11-09");
  });
  it("zero returns anchor before explicit roll; option notice never inherits fee rollover", () => {
    const p = setup(), f = facts("2026-11-07");
    expect(calculatePeriod(p, period("events.contractEffective", 0), f).on).toBe("2026-11-07");
    expect(calculatePeriod(p, { ...businessPeriod(), offset: { days: 0, direction: "after" }, roll: "next_business" }, f).on).toBe("2026-11-09");
    expect(calculatePeriod(p, { ...businessPeriod(), offset: { days: 0, direction: "after" }, roll: "previous_business" }, f).on).toBe("2026-11-06");
  });
  it("requires exact calendar version and coverage; never silently means weekdays", () => {
    expect(calculatePeriod(setup(), { ...businessPeriod(), calendarVersion: 2 }, facts("2026-11-02")).on).toBeNull();
    expect(calculatePeriod(setup(), businessPeriod(), facts("2026-12-31")).on).toBeNull();
    expect(() => calculatePeriod(setup(), { ...period(), count: "business" }, facts("2026-11-02"))).toThrow();
  });
  it("date-only remains date-only; cutoffs use local DST offsets", () => {
    const p = setup(), descriptor = { ...period("events.contractEffective", 0), cutoff: "17:00:00" };
    expect(calculatePeriod(p, descriptor, facts("2026-03-07")).at).toBe("2026-03-07T22:00:00.000Z");
    expect(calculatePeriod(p, descriptor, facts("2026-03-08")).at).toBe("2026-03-08T21:00:00.000Z");
    expect(calculatePeriod(p, period(), facts("2026-11-02")).at).toBeNull();
    expect(calculatePeriod(p, { ...descriptor, cutoff: "02:30:00" }, facts("2026-03-08")).on).toBeNull();
    expect(calculatePeriod(p, { ...descriptor, cutoff: "01:30:00" }, facts("2026-11-01")).on).toBeNull();
  });
  it("split-county and missing county zones stay unknown without professional confirmation", () => {
    const p = setup(), f = { ...facts("2026-11-02"), "home.countyFips": confirmed("42001", "census") };
    expect(propertyZone(p, f)).toBeNull();
    const timed = { ...period(), cutoff: "17:00:00" };
    expect(calculatePeriod(p, timed, f).on).toBeNull();
    expect(calculatePeriod(p, timed, { ...f, "home.timeZone": confirmed("America/Chicago", "professional_confirmed") }).at).toBe("2026-11-07T23:00:00.000Z");
    expect(calculatePeriod(p, timed, {}).on).toBeNull();
  });
  it("annual first occurrence keeps three CORE fields null and round-trips convention", () => {
    const descriptor: Period = { kind: "period", annual: { month: 4, day: 15 }, anchor: "events.contractEffective", firstOccurrence: "on_or_after", calendarId: null, calendarVersion: null, roll: "none", cutoff: null, zone: "property" };
    const core = toCoreFields(setup(), descriptor, facts("2026-04-15"));
    expect(core).toMatchObject({ due_on: "2026-04-15", period_days: null, day_basis: null, counts_from_key: null, counts_from_on: "2026-04-15" });
    expect(countingConventionSchema.parse(JSON.parse(JSON.stringify(core.counting_convention)))).toEqual(core.counting_convention);
    expect(calculatePeriod(setup(), descriptor, facts("2026-04-16")).on).toBe("2027-04-15");
  });
  it("missing day counts leave CORE all-null, and confirmed absolute dates bypass arithmetic with provenance", () => {
    const p = setup(), descriptor = p.rules[0].effect;
    if (descriptor.kind !== "period") throw new Error("Expected period");
    expect(toCoreFields(p, descriptor, facts("2026-11-02"))).toMatchObject({ due_on: null, period_days: null, day_basis: null, counts_from_key: null });
    const absolute = { on: "2027-01-04", provenance: "document_confirmed" as const, asOf: "2026-11-12T00:00:00Z" };
    const result = calculatePeriod(p, descriptor, {}, absolute);
    expect(result).toMatchObject({ on: "2027-01-04", convention: { absoluteDate: absolute } });
  });
  it("earliest/latest anchors require all receipts; mixed precision is unknown", () => {
    const raw = paPack(); raw.facts.push({ key: "events.received", type: "event", label: "Receipt", askRole: "agent", countsFromKey: "received" });
    const p = statePackSchema.parse(raw);
    const descriptor: Period = { ...period(), anchorChoice: { operator: "latest", events: ["events.contractEffective", "events.received"] } };
    const f = facts("2026-11-02");
    expect(calculatePeriod(p, descriptor, f).on).toBeNull();
    expect(calculatePeriod(p, descriptor, { ...f, "events.received": confirmed({ on: "2026-11-04", at: null, zone: null }) }).on).toBe("2026-11-09");
    expect(calculatePeriod(p, descriptor, { ...f, "events.received": confirmed({ on: "2026-11-04", at: "2026-11-04T12:00:00Z", zone: null }) }).on).toBeNull();
  });
  it("ISO year boundaries remain valid dates or explicit unknowns", () => {
    const p = setup();
    const annual: Period = { kind: "period", annual: { month: 4, day: 15 }, anchor: "events.contractEffective", firstOccurrence: "on_or_after", calendarId: null, calendarVersion: null, roll: "none", cutoff: null, zone: "property" };
    expect(calculatePeriod(p, annual, facts("0001-01-01")).on).toBe("0001-04-15");
    expect(calculatePeriod(p, annual, facts("9999-12-31")).on).toBeNull();
    expect(calculatePeriod(p, period("events.contractEffective", 1), facts("9999-12-31")).on).toBeNull();
  });

  it("a missing county-zone row cannot be replaced by a professional zone", () => {
    const p = setup();
    const f = { ...facts("2026-11-02"), "home.countyFips": confirmed("42005", "census"), "home.timeZone": confirmed("America/New_York", "professional_confirmed") };
    expect(propertyZone(p, f)).toBeNull();
    expect(calculatePeriod(p, { ...period(), cutoff: "17:00:00" }, f)).toMatchObject({ on: null, missing: ["home.timeZone"] });
  });

  it("annual calendar coverage is needed for the computed/rolled date, not the anchor year", () => {
    const p = setup();
    const annual: Period = { kind: "period", annual: { month: 4, day: 11 }, anchor: "events.contractEffective", firstOccurrence: "on_or_after", calendarId: "fixture-holidays", calendarVersion: 1, roll: "next_business", cutoff: null, zone: "property" };
    expect(calculatePeriod(p, annual, facts("2025-11-02")).on).toBe("2026-04-13");
    expect(calculatePeriod(p, annual, facts("2027-01-01")).on).toBeNull();
  });

});
