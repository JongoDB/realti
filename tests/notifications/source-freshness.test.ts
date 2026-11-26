vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notificationPreferences, ruleSources, ruleSourceSnapshots, ruleVersionSources, statePackReleases, stateRules, stateRuleVersions } from "../../lib/db/schema";
import { savePreferences } from "../../lib/notifications/preferences";
import { readReminderGroup, readReminderStep } from "../../lib/notifications/reminders";
import { readPlanScreen } from "../../lib/plans/screen";
import { canonicalJson, ruleContentHash } from "../../lib/state-rules/model";
import { updateStep } from "../../lib/steps/commands";
import { resetApp } from "../helpers/db";
import { changesFixture } from "../plans/changes-fixtures";

describe("docs/specs/state-rules.md: reminders and Plan share source freshness", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-06-30T12:00:00Z"));
    await resetApp();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("warns on missed July freshness in both readers, retaining the whole check day and successful-retrieval interval", async () => {
    // Substitute only the existing server evidence seam. Source rows, pinned
    // dependencies, date commands, authorization and both readers stay real.
    const f = await changesFixture(), pack = f.pack(), rule = pack.rules[0];
    const source = pack.sources[0], snapshot = source.snapshots[0];
    await f.db.transaction(async tx => {
      const [release] = await tx.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false,
        pack, contentHash: createHash("sha256").update(canonicalJson(pack)).digest("hex") }).returning();
      await tx.insert(stateRules).values({ ruleId: rule.ruleId, effectiveAt: rule.effectiveAt });
      await tx.insert(stateRuleVersions).values({ ruleId: rule.ruleId, version: rule.version, envelope: rule, contentHash: ruleContentHash(rule), packId: release.id, origin: "import" });
      const url = new URL(source.url);
      await tx.insert(ruleSources).values({ sourceId: source.sourceId, canonicalUrl: source.url, publisher: source.publisher, rights: source.rights,
        permissionNotes: source.permissionNotes, allowedHost: url.hostname, allowedPath: url.pathname, health: "healthy", intervalDays: 30,
        lastSuccessAt: new Date("2027-06-30T12:00:00Z"), nextDueAt: new Date("2027-07-30T23:59:59Z") });
      await tx.insert(ruleSourceSnapshots).values({ sourceId: source.sourceId, hash: snapshot.hash, normalizedText: snapshot.text,
        fetchedAt: new Date("2027-06-30T12:00:00Z"), pageMap: snapshot.pages });
      await tx.insert(ruleVersionSources).values(rule.citations.map(citation => ({ ruleId: rule.ruleId, version: rule.version,
        sourceId: citation.sourceId, snapshotHash: citation.snapshotHash, quote: citation.quote, locator: citation.locator })));
    });
    expect(await updateStep(f.people.buyer, f.search.id, f.step.id, { dueOn: "2027-07-02", ownerRole: "buyer" })).toMatchObject({ ok: true });
    await savePreferences(f.people.buyer, f.search.id, { reminders: true, copies: false, digest: false });
    const [pref] = await f.db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, f.people.buyer));
    for (const { name, now, lastSuccess, cachedDue, warning } of [
      { name: "whole July 1 window", now: "2027-07-01T23:59:59Z", lastSuccess: "2027-06-30T12:00:00Z", cachedDue: "2027-07-30T23:59:59Z", warning: false },
      { name: "missed July 1 despite later cached interval", now: "2027-07-02T00:00:00Z", lastSuccess: "2027-06-30T12:00:00Z", cachedDue: "2027-07-30T23:59:59Z", warning: true },
      { name: "successful retrieval with obsolete cached deadline", now: "2027-07-02T00:00:00Z", lastSuccess: "2027-07-01T12:00:00Z", cachedDue: "2027-07-01T12:00:00Z", warning: false },
    ]) {
      await f.db.update(ruleSources).set({ lastSuccessAt: new Date(lastSuccess), nextDueAt: new Date(cachedDue) }).where(eq(ruleSources.sourceId, source.sourceId));
      const at = new Date(now); vi.setSystemTime(at);
      expect(await f.db.transaction(tx => readReminderStep(tx, f.people.buyer, f.search.id, f.step.id, at)))
        .toMatchObject({ actionable: true, hasDateEvidence: true, recipient: true, date: { zone: "America/New_York" } });
      const plan = await readPlanScreen(f.people.buyer, f.search.id);
      if (!plan.ok || plan.mode !== "stored") throw new Error("Expected the household's stored Plan");
      const row = plan.groups.open.find(row => row.id === f.step.id);
      expect(row).toBeDefined();
      expect(row!.source.warnings.includes("Source check overdue"), name).toBe(warning);
      const group = await f.db.transaction(tx => readReminderGroup(tx, pref.id, at));
      expect.soft(group?.opportunities.find(opportunity => opportunity.stepId === f.step.id), name)
        .toMatchObject({ warning, dueOn: "2027-07-02", lead: 1 });
    }
  });
});
