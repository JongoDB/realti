import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { homes, plans, statePackReleases } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { reportProfessionalConfirmation } from "../../lib/plans/intake";
import { confirmationStatement, emptyIntake } from "../../lib/plans/model";
import { readIntakeView } from "../../lib/plans/read";
import { paPack, citation } from "../fixtures/state-packs/builders";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

let release = 0;

describe("docs/specs/plan.md — property-local professional confirmation date", () => {
  beforeEach(resetApp);
  afterEach(() => vi.useRealTimers());
  it.each([
    ["Pacific/Kiritimati", "2026-11-13", "2026-11-14", false],
    ["America/New_York", "2026-11-12", "2026-11-13", false],
    [null, "2026-11-13", "2026-11-14", false],
    ["America/New_York", "2026-11-13", "2026-11-14", true],
  ])("uses %s through %s and rejects %s (explicit no-home: %s)", async (zone, maximum, future, explicitNoHome) => {
    const f = await commandFixture();
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia County", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() } }).where(eq(homes.id, f.home.id));
    const pack = paPack();
    pack.release = ++release;
    pack.countyTimeZones = zone ? [{ countyFips: "42101", zones: [zone], citations: [citation] }] : [];
    await f.db.insert(statePackReleases).values({ state: "PA", release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: "b".repeat(64) });
    if (explicitNoHome) await f.db.insert(plans).values({ searchId: f.search.id, facts: { intake: { ...emptyIntake(), contextHomeId: f.home.id } } });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-12T12:00:00Z"));
    expect(await readIntakeView(f.people.buyer, f.search.id, explicitNoHome ? null : f.home.id)).toMatchObject({ confirmationMaxOn: maximum });
    const input = (confirmedOn: string) => ({ mutationId: crypto.randomUUID(), homeId: explicitNoHome ? null : f.home.id, answers: { "household.financing": "cash" }, confirmation: { role: "lender", confirmedOn, statement: confirmationStatement } });
    expect(await reportProfessionalConfirmation(f.people.buyer, f.search.id, input(maximum))).toMatchObject({ ok: true });
    expect(await reportProfessionalConfirmation(f.people.partner, f.search.id, input(future))).toEqual({ ok: false, code: "validation" });
  });
});
