import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalogSources, parseAssistanceCatalog, type AssistanceCatalog, type CatalogSource } from "@/lib/assistance-programs/catalog";
import { projectAssistanceReference, type CatalogSourceState } from "@/lib/assistance-programs/reference";
import { hashText } from "@/lib/state-rules/model";

async function api() {
  const path = "../../lib/assistance-programs/reference";
  const loaded = await import(path).catch(() => ({})) as Record<string, unknown>;
  expect(loaded.projectAssistanceReference).toBeTypeOf("function");
  return loaded as { projectAssistanceReference: (input: { catalog: AssistanceCatalog | null; state: string | null; countyFips: string | null; hasHome: boolean; now: Date; automationEnabled: boolean; sources?: unknown[] }) => Record<string, unknown> };
}
const catalog = () => parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
const primary = "phfa.reference.appendix-a-primary.v1", mirror = "phfa.reference.appendix-a-pm.v1";
const now = new Date("2027-02-01T12:00:00Z");
const limits = { purchasePriceLimitCents: 73_060_000, incomeLimitOneTwoCents: 14_720_000, incomeLimitThreePlusCents: 17_170_000 };
const recheck = "Program details need re-check · Confirm current terms with PHFA";

function everySource(value: AssistanceCatalog) {
  return [...value.records, ...value.countyLimits].flatMap(record => record.sources);
}
function reviewedCatalog() {
  const value = structuredClone(catalog());
  // A normalized-text fixture baseline, never a raw-PDF byte receipt. Update
  // every occurrence so the real catalog parser validates duplicate identity.
  for (const source of everySource(value)) {
    source.rights = "public_government";
    source.health = "healthy";
    source.reviewedSnapshotHash = hashText(`Reviewed normalized public text: ${source.mirrorGroup ?? source.rulesSourceId}`);
  }
  return parseAssistanceCatalog(value);
}
function currentSources(value: AssistanceCatalog): CatalogSourceState[] {
  return catalogSources(value).map(source => ({ sourceId: source.rulesSourceId, rights: "public_government", health: "healthy", intervalDays: 30,
    lastSuccessAt: "2027-01-31T12:00:00Z", nextDueAt: "2027-03-02T23:59:59Z", latestHash: source.reviewedSnapshotHash,
    observation: { status: "success", attemptedAt: "2027-01-31T12:00:00Z", snapshotHash: source.reviewedSnapshotHash },
    job: { state: "succeeded", code: null, attemptedAt: "2027-01-31T12:00:00Z" },
  }));
}
function project(value: AssistanceCatalog, sources = currentSources(value), automationEnabled = true) {
  return projectAssistanceReference({ catalog: value, state: "PA", countyFips: "42101", hasHome: true, now, automationEnabled, sources });
}
function sourceState(states: CatalogSourceState[], id: string) {
  const source = states.find(source => source.sourceId === id);
  if (!source) throw new Error(`Missing fixture source ${id}`);
  return source;
}
function changeAll(value: AssistanceCatalog, id: string, change: Partial<CatalogSource>) {
  for (const source of everySource(value)) if (source.rulesSourceId === id) Object.assign(source, change);
  return parseAssistanceCatalog(value);
}
function expectCountyIdentity(view: ReturnType<typeof project>) {
  expect(view.county).toMatchObject({ countyFips: "42101", name: "Philadelphia", checkedAt: "2026-11-26" });
  expect(view.county?.sources).toEqual(expect.arrayContaining([
    expect.objectContaining({ url: "https://www.phfa.org/forms/sellersguide/appendices/a.pdf", checkedAt: "2026-11-26", effectiveOn: "2026-07-01" }),
    expect.objectContaining({ url: "https://pm.phfa.org/forms/sellersguide/appendices/a.pdf", checkedAt: "2026-11-26", effectiveOn: "2026-07-01" }),
  ]));
  expect(view.programs.find(program => program.id === "phfa.keystone-home"))
    .toMatchObject({ name: "Keystone Home Loan", url: "https://www.phfa.org/programs/purchase/khl.aspx" });
  expect(view.eligibilityNotice).toBe("You may qualify — check with PHFA or a participating lender. Realti has not checked eligibility.");
}
describe("docs/specs/cash-to-close.md — assistance source freshness", () => {
  it("keeps both published bands visible when rights and normalized baseline are pending", async () => {
    const { projectAssistanceReference } = await api();
    const view = projectAssistanceReference({ catalog: catalog(), state: "PA", countyFips: "42101", hasHome: true, now: new Date("2026-11-26T13:00:00Z"), automationEnabled: true });
    expect(view).toMatchObject({ automation: "disabled", county: { limits: { purchasePriceLimitCents: 73_060_000, incomeLimitOneTwoCents: 14_720_000, incomeLimitThreePlusCents: 17_170_000 } } });
  });
  it("keeps the human July review separate from unavailable automated checks", async () => {
    const { projectAssistanceReference } = await api();
    const input = { catalog: catalog(), state: "PA", countyFips: "42101", hasHome: true, automationEnabled: false };
    expect(projectAssistanceReference({ ...input, now: new Date("2027-07-01T23:59:59Z") })).toMatchObject({ county: { limits: expect.any(Object) } });
    const stale = projectAssistanceReference({ ...input, now: new Date("2027-07-02T00:00:00Z") });
    expect(stale).toMatchObject({ automation: "disabled", county: { limits: null, effectiveFrom: "2026-07-01", checkedAt: "2026-11-26" } });
  });

  it.each([false, true])("overdue automation keeps reviewed figures and public criteria visible: enabled=%s", automationEnabled => {
    const value = reviewedCatalog(), states = currentSources(value), baseline = project(value);
    for (const source of states) {
      source.lastSuccessAt = "2026-12-01T12:00:00Z";
      source.nextDueAt = "2026-12-31T23:59:59Z";
      source.observation!.attemptedAt = "2026-12-01T12:00:00Z";
      source.job!.attemptedAt = "2026-12-01T12:00:00Z";
    }
    const view = project(value, states, automationEnabled);
    expect(view).toMatchObject({ automation: automationEnabled ? "overdue" : "disabled", county: { limits } });
    expect(view.programs).toEqual(baseline.programs.map(program => ({ ...program, sources: expect.any(Array) })));
    expect(view.county?.sources[0].warnings).toContain(automationEnabled ? "Automated source check overdue" : "Automated source checks disabled");
    expectCountyIdentity(view);
  });

  it.each(["budget_exhausted", "billing_cooldown", "billing_or_job_pending"])("a %s check deferred before a hash attempt keeps reviewed figures visible", code => {
    const value = reviewedCatalog(), states = currentSources(value);
    sourceState(states, primary).job = { state: "postponed", code, attemptedAt: "2027-02-01T12:00:00Z" };
    const view = project(value, states, false);
    expect(view).toMatchObject({ automation: "disabled", county: { limits } });
    expect(view.programs.find(program => program.id === "phfa.keystone-home"))
      .toMatchObject({ stale: false, summary: expect.any(String), publicCriteria: expect.any(Array) });
  });

  it.each([false, true])("a changed normalized primary PDF suppresses its dependents even with automation enabled=%s", automationEnabled => {
    const value = reviewedCatalog(), states = currentSources(value), baseline = project(value, states, automationEnabled);
    const changed = sourceState(states, primary);
    changed.latestHash = hashText("Changed normalized Appendix A county table.");
    changed.observation = { status: "success", attemptedAt: "2027-02-01T12:00:00Z", snapshotHash: changed.latestHash };
    const view = project(value, states, automationEnabled);
    expect(view.county).toMatchObject({ limits: null, effectiveFrom: "2026-07-01" });
    expect(view.programs.find(program => program.id === "phfa.keystone-home")).toMatchObject({ stale: true, summary: null, publicCriteria: [] });
    for (const id of ["phfa.keystone-advantage", "phfa.kfit"]) expect(view.programs.find(program => program.id === id)).toEqual(baseline.programs.find(program => program.id === id));
    expect(view.county?.sources[0].warnings).toContain(recheck);
    expectCountyIdentity(view);
  });

  it("different current mirror hashes conflict even when each matches its own reviewed baseline", () => {
    const value = changeAll(reviewedCatalog(), mirror, { reviewedSnapshotHash: hashText("A different reviewed normalized pm appendix.") });
    const view = project(value);
    expect(view.county?.limits).toBeNull();
    expect(view.county?.sources.slice(0, 2).every(source => source.warnings.includes(recheck))).toBe(true);
    expect(view.programs.find(program => program.id === "phfa.keystone-home")).toMatchObject({ stale: true, summary: null, publicCriteria: [] });
    expectCountyIdentity(view);
  });

  it("a changed program page suppresses only that program's eligibility summary", () => {
    const value = reviewedCatalog(), states = currentSources(value), baseline = project(value);
    sourceState(states, "phfa.reference.kfit.v1").latestHash = hashText("Changed normalized K-FIT program terms.");
    const view = project(value, states);
    expect(view.county?.limits).toEqual(limits);
    expect(view.programs.find(program => program.id === "phfa.kfit"))
      .toMatchObject({ name: "K-FIT", url: "https://www.phfa.org/programs/assistance/kfit.aspx", stale: true, summary: null, publicCriteria: [] });
    expect(view.programs.find(program => program.id === "phfa.keystone-advantage")).toEqual(baseline.programs.find(program => program.id === "phfa.keystone-advantage"));
    expectCountyIdentity(view);
  });

  it.each(["observation", "failed job", "uncertain job"])("a failed attempted hash check suppresses affected details: %s", kind => {
    const value = reviewedCatalog(), states = currentSources(value), failed = sourceState(states, primary);
    if (kind === "observation") failed.observation = { status: "failure", attemptedAt: "2027-02-01T12:00:00Z", snapshotHash: null };
    else failed.job = { state: kind === "failed job" ? "failed" : "uncertain", code: "provider_unavailable", attemptedAt: "2027-02-01T12:00:00Z" };
    const view = project(value, states);
    expect(view.county).toMatchObject({ limits: null, effectiveFrom: "2026-07-01" });
    expect(view.programs.find(program => program.id === "phfa.keystone-home")).toMatchObject({ stale: true, summary: null, publicCriteria: [] });
    expectCountyIdentity(view);
  });

  it("repeated changed observations cannot approve details or alter human dates", () => {
    const value = reviewedCatalog(), states = currentSources(value), before = structuredClone(value);
    const changed = sourceState(states, primary);
    changed.latestHash = hashText("Unreviewed normalized Appendix A replacement.");
    for (const attemptedAt of ["2027-01-30T12:00:00Z", "2027-01-31T12:00:00Z"]) {
      changed.observation = { status: "success", attemptedAt, snapshotHash: changed.latestHash };
      const view = project(value, states);
      expect(view.county).toMatchObject({ limits: null, effectiveFrom: "2026-07-01", checkedAt: "2026-11-26" });
      expect(view.county?.sources[0].warnings).toContain(recheck);
    }
    expect(value).toEqual(before);
  });

  it("unchanged checks advance neither catalog human-review dates nor effective dates", () => {
    const value = reviewedCatalog(), states = currentSources(value), before = structuredClone(value);
    for (const source of states) {
      source.lastSuccessAt = "2027-02-01T12:00:00Z";
      source.observation!.attemptedAt = "2027-02-01T12:00:00Z";
      source.job!.attemptedAt = "2027-02-01T12:00:00Z";
    }
    const view = project(value, states);
    expect(view).toMatchObject({ automation: "current", county: { limits, checkedAt: "2026-11-26", effectiveFrom: "2026-07-01" } });
    expectCountyIdentity(view);
    expect(value).toEqual(before);
    for (const program of view.programs) for (const source of program.sources) expect(source.checkedAt).toBe("2026-11-26");
    for (const target of [view, ...view.programs]) for (const key of ["income", "householdSize", "creditScore", "assets", "personalResult", "eligible", "score", "matchedCount"]) expect(target).not.toHaveProperty(key);
  });

  it.each([null, "42000"])("unknown or unmapped county %s keeps public program references without invented limits", countyFips => {
    const value = reviewedCatalog();
    const view = projectAssistanceReference({ catalog: value, state: "PA", countyFips, hasHome: true, now, automationEnabled: true, sources: currentSources(value) });
    expect(view.county).toBeNull();
    expect(view.programs.find(program => program.id === "phfa.keystone-home"))
      .toMatchObject({ name: "Keystone Home Loan", url: "https://www.phfa.org/programs/purchase/khl.aspx", stale: false, summary: expect.any(String) });
    expect(view.programs[0].sources).toEqual(expect.arrayContaining([expect.objectContaining({ url: "https://www.phfa.org/forms/sellersguide/appendices/a.pdf" })]));
  });

  it.each(["effectiveFrom", "sourcePeriod"] as const)("missing county %s is a gap rather than inferred effectiveness", field => {
    const value = reviewedCatalog(), row = value.countyLimits.find(row => row.countyFips === "42101")!;
    row[field] = null;
    const view = project(parseAssistanceCatalog(value));
    expect(view.county?.limits).toBeNull();
    expect(view.county?.checkedAt).toBe("2026-11-26");
    expect(view.county?.effectiveFrom).toBe(field === "effectiveFrom" ? null : "2026-07-01");
    expectCountyIdentity(view);
  });
});
