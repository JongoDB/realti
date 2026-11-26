import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deals, homes, plans, steps } from "../../lib/db/schema";
import { planContext, type Context, type Step } from "../../lib/deals/context";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { generationEvidence } from "../../lib/plans/evidence";
import { emptyIntake } from "../../lib/plans/model";
import { reminderTiming, reminderTimingFromContext, readReminderDateContext } from "../../lib/notifications/reminder-dates";
import { commandFixture } from "../deals/command-fixtures";
import { citation, period } from "../fixtures/state-packs/builders";
import { reviewPack } from "../plans/changes-fixtures";
import { resetApp } from "../helpers/db";

let f: Awaited<ReturnType<typeof fixture>>;
async function fixture() {
  const value = await commandFixture();
  const [home] = await value.db.update(homes).set({ jurisdictionAddressKey: addressKey(value.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: "2026-01-01T12:00:00Z" } }).where(eq(homes.id, value.home.id)).returning();
  const context = await value.db.transaction(tx => planContext(tx, value.people.buyer, value.search.id));
  if (!context.ok) throw new Error("fixture context");
  const intake = emptyIntake(); intake.contextHomeId = home.id;
  context.plan.facts = { intake };
  const [step] = await value.db.insert(steps).values({ planId: context.plan.id, title: "Synthetic timing", domain: "general", ownerRole: "buyer", reason: "Timing fixture", sourceKind: "manual", dueOn: "2026-03-08" }).returning();
  const pack = reviewPack();
  vi.spyOn(generationEvidence, "load").mockImplementation(async () => ({ packs: [pack], checks: [] }));
  return { ...value, home, context, step, pack };
}
const convention = (on: string, cutoff = "17:00:00", computedUtc: string | null = `${on}T21:00:00Z`, zone: string | null = "America/New_York") => ({ schemaVersion: 1, period: { ...period(), cutoff }, inputs: {}, absoluteDate: null, propertyZone: zone, computedUtc });
const timing = (now: string, step: Partial<Step> = {}, ctx: Context = f.context) => f.db.transaction(tx => reminderTiming(tx, ctx, { ...f.step, ...step }, new Date(now)));
const dateContext = (step: Partial<Step> = {}, ctx: Context = f.context) => f.db.transaction(tx => readReminderDateContext(tx, ctx, { ...f.step, ...step }));

describe("docs/specs/notifications.md — persisted reminder date timing", () => {
  beforeEach(async () => { await resetApp(); f = await fixture(); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each([["2026-03-05T17:00:00Z", 3], ["2026-03-07T17:00:00Z", 1], ["2026-03-08T16:00:00Z", 0]] as const)("uses calendar opportunity at %s", async (now, lead) => {
    expect(await timing(now)).toMatchObject({ lead, dueOn: "2026-03-08", zone: "America/New_York", cutoff: null });
  });
  it.each(["2026-03-04T17:00:00Z", "2026-03-06T17:00:00Z", "2026-03-09T17:00:00Z"])("does not catch up or create other leads at %s", async now => { expect(await timing(now)).toBeNull(); });
  it.each([["2026-03-08", "2026-03-08T05:00:00Z", "2026-03-09T04:00:00Z"], ["2026-11-01", "2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z"]])("expires at next local midnight on DST date %s", async (dueOn, now, expires) => {
    expect(await timing(now, { dueOn })).toMatchObject({ lead: 0, expiresAt: new Date(expires) });
    expect(await timing(new Date(Date.parse(expires) - 1).toISOString(), { dueOn })).not.toBeNull();
    expect(await timing(expires, { dueOn })).toBeNull();
  });
  it("reuses validated server context for pure timing without any further queries", async () => {
    const context = await dateContext();
    vi.mocked(generationEvidence.load).mockClear();
    expect(reminderTimingFromContext(f.step.dueOn, context, new Date("2026-03-08T16:00:00Z"))).toEqual({ dueOn: "2026-03-08", lead: 0, zone: "America/New_York", cutoff: null, expiresAt: new Date("2026-03-09T04:00:00Z") });
    expect(generationEvidence.load).not.toHaveBeenCalled();
    expect(reminderTimingFromContext(null, context, new Date())).toBeNull();
    expect(reminderTimingFromContext("2026-02-30", context, new Date())).toBeNull();
    expect(reminderTimingFromContext(f.step.dueOn, context, new Date(NaN))).toBeNull();
  });
  it("rejects both saved choices of an ambiguous fall-back cutoff on its actual due date", async () => {
    for (const at of ["2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"]) {
      const step = { dueOn: "2026-11-01", countingConvention: convention("2026-11-01", "01:30:00", at) };
      expect(await dateContext(step)).toMatchObject({ timed: true, missing: true });
      expect(await timing("2026-11-01T04:30:00Z", step)).toBeNull();
    }
  });
  it("skips an early confirmed cutoff before the daily batch", async () => {
    expect(await timing("2026-03-08T12:00:00Z", { countingConvention: convention("2026-03-08", "07:00:00", "2026-03-08T11:00:00Z") })).toBeNull();
  });
  it("uses property today rather than UTC today or process timezone", async () => {
    vi.stubEnv("TZ", "Pacific/Honolulu");
    expect(await timing("2026-03-09T03:59:59Z")).toMatchObject({ lead: 0 });
    expect(await timing("2026-03-08T04:59:59Z")).toMatchObject({ lead: 1 });
  });
  it.each([["2026-03-08T09:59:59.999Z", false], ["2026-03-08T10:00:00Z", true], ["2026-03-08T23:59:59.999Z", true], ["2026-03-09T00:00:00Z", false]] as const)("zoneless date-only UTC window %s", async (now, allowed) => {
    f.context.plan.facts = { intake: emptyIntake() };
    const result = await timing(now);
    if (allowed) expect(result).toEqual({ dueOn: "2026-03-08", lead: 0, zone: null, cutoff: null, expiresAt: new Date("2026-03-09T00:00:00Z") });
    else expect(result).toBeNull();
  });
  it("caps timed expiry at the stored confirmed instant, without recomputing its due date", async () => {
    const countingConvention = convention("2026-03-08");
    expect(await timing("2026-03-08T20:59:59Z", { countingConvention })).toMatchObject({ cutoff: new Date("2026-03-08T21:00:00Z"), expiresAt: new Date("2026-03-08T21:00:00Z") });
    expect(await timing("2026-03-08T21:00:00Z", { countingConvention })).toBeNull();
    expect(await timing("2026-03-05T17:00:00Z", { countingConvention })).toMatchObject({ expiresAt: new Date("2026-03-06T05:00:00Z") });
  });
  it.each([
    convention("2026-03-08", "17:00:00", null),
    convention("2026-03-08", "17:00:00", "2026-03-08T22:00:00Z"),
    convention("2026-03-08", "17:00:00", "2026-03-08T21:00:00Z", "America/Chicago"),
    convention("2026-03-07", "17:00:00", "2026-03-07T22:00:00Z"),
    convention("2026-03-08", "02:30:00", "2026-03-08T07:30:00Z"),
    convention("2026-11-01", "01:30:00", "2026-11-01T05:30:00Z"),
    { period: { cutoff: "17:00:00" } },
    { computedUtc: "2026-03-08T21:00:00Z" },
  ])("rejects stale, missing, invalid, gap or fold cutoff %#", async countingConvention => {
    expect(await timing("2026-03-08T16:00:00Z", { countingConvention })).toBeNull();
    expect(await dateContext({ countingConvention })).toMatchObject({ timed: true, missing: true, cutoff: null });
  });
  it("rejects timed missing-zone work without disabling date-only fallback", async () => {
    f.pack.countyTimeZones = [];
    expect(await timing("2026-03-08T16:00:00Z", { countingConvention: convention("2026-03-08") })).toBeNull();
    expect(await timing("2026-03-08T16:00:00Z")).toMatchObject({ zone: null, cutoff: null });
  });
  it("exposes missing context for a future timed date independently of today's lead", async () => {
    f.pack.countyTimeZones = [];
    expect(await dateContext({ dueOn: "2026-12-20", countingConvention: convention("2026-12-20") })).toEqual({ zone: null, cutoff: null, timed: true, missing: true });
    expect(await dateContext()).toEqual({ zone: null, cutoff: null, timed: false, missing: true });
  });
  it("uses current county evidence and accepts only address-bound professionally confirmed split-county zones", async () => {
    f.pack.countyTimeZones = [{ countyFips: "42101", zones: ["America/New_York", "America/Chicago"], citations: [citation] }];
    const intake = emptyIntake(); intake.contextHomeId = f.home.id;
    const fact = { value: "America/New_York", provenance: "household_confirmed" as const, asOf: "2026-01-01T12:00:00Z", recordedByUserId: f.people.buyer };
    intake.homes[f.home.id] = { [addressKey(f.home)]: { "home.timeZone": fact } };
    f.context.plan.facts = { intake };
    expect((await dateContext()).zone).toBeNull();
    intake.homes[f.home.id][addressKey(f.home)]["home.timeZone"] = { ...fact, provenance: "professional_confirmed", professionalConfirmation: { role: "title", confirmedOn: "2026-01-01" } };
    expect((await dateContext()).zone).toBe("America/New_York");
    intake.homes[f.home.id] = { ["a".repeat(64)]: intake.homes[f.home.id][addressKey(f.home)] };
    expect((await dateContext()).zone).toBeNull();
  });
  it("uses latest matching-state county table while rule warning status does not cancel a saved date", async () => {
    f.pack.rules[0].status = "needs-re-check";
    const newer = structuredClone(f.pack); newer.release++; newer.countyTimeZones = [];
    const unrelated = structuredClone(f.pack); unrelated.state = "MD"; unrelated.release = 99;
    vi.mocked(generationEvidence.load).mockResolvedValue({ packs: [unrelated, f.pack, newer], checks: [] });
    expect((await dateContext()).zone).toBeNull();
    vi.mocked(generationEvidence.load).mockResolvedValue({ packs: [f.pack], checks: [] });
    expect(await timing("2026-03-08T16:00:00Z")).toMatchObject({ lead: 0 });
  });
  it("uses own Deal home even if another home is current, and never trusts a stored convention zone alone", async () => {
    const [deal] = await f.db.insert(deals).values({ planId: f.context.plan.id, homeId: f.home.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: "2026-01-01", createdByUserId: f.people.buyer }).returning();
    const ctx: Context = { ...f.context, deal };
    const [otherHome] = await f.db.insert(homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/other", canonicalUrl: "https://example.com/other", savedByUserId: f.people.buyer }).returning();
    const intake = emptyIntake(); intake.contextHomeId = otherHome.id;
    ctx.plan.facts = { intake };
    expect(await dateContext({ dealId: deal.id }, ctx)).toMatchObject({ zone: "America/New_York" });
    expect(await dateContext({ countingConvention: convention("2026-03-08") }, f.context)).toMatchObject({ zone: null, timed: true, missing: true });
    expect(await dateContext({}, { ...f.context, dealRows: [deal] })).toMatchObject({ zone: "America/New_York" });
    expect(await dateContext({ dealId: deal.id }, { ...ctx, deal: { ...deal, homeId: null } })).toMatchObject({ zone: null });
  });
  it("refuses county evidence after a home address changes", async () => {
    await f.db.update(homes).set({ addressLine: "2 Changed St" }).where(eq(homes.id, f.home.id));
    expect(await dateContext()).toEqual({ zone: null, cutoff: null, timed: false, missing: true });
    expect(await dateContext({ countingConvention: convention("2026-03-08") })).toMatchObject({ timed: true, missing: true });
  });
  it("reads current home and evidence only once and performs no Plan writes", async () => {
    const before = await f.db.select().from(plans).where(eq(plans.id, f.context.plan.id));
    const beforeSteps = await f.db.select().from(steps).where(and(eq(steps.planId, f.context.plan.id), eq(steps.id, f.step.id)));
    await f.db.transaction(async tx => {
      const select = vi.spyOn(tx, "select");
      expect(await reminderTiming(tx, f.context, f.step, new Date("2026-03-08T16:00:00Z"))).not.toBeNull();
      expect(select).toHaveBeenCalledTimes(1);
    });
    expect(generationEvidence.load).toHaveBeenCalledTimes(1);
    expect(await f.db.select().from(plans).where(eq(plans.id, f.context.plan.id))).toEqual(before);
    expect(await f.db.select().from(steps).where(eq(steps.id, f.step.id))).toEqual(beforeSteps);
  });
});
