vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deals, homes, mailAttempts, notificationDeliveries, notificationOpportunities, notificationPreferences, notificationRuntime, planEvents, plans, planStepOrigins, ruleSources, ruleSourceSnapshots, ruleVersionSources, statePackReleases, stateRules, stateRuleVersions, steps } from "../../lib/db/schema";
import { MailFailure } from "../../lib/email/failure";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { evaluateReminder, readReminderGroup, readReminderStep } from "../../lib/notifications/reminders";
import { runNotificationWorker } from "../../lib/notifications/worker";
import { generationEvidence } from "../../lib/plans/evidence";
import { emptyIntake } from "../../lib/plans/model";
import type { GeneratedFields } from "../../lib/plans/origins";
import { toRulesFacts } from "../../lib/state-rules/intake-adapter";
import { selectRuleVersion } from "../../lib/state-rules/selection";
import { canonicalJson, ruleContentHash, type StatePack } from "../../lib/state-rules/model";
import { transitionStep, updateStep } from "../../lib/steps/commands";
import { resetApp } from "../helpers/db";
import { period } from "../fixtures/state-packs/builders";
import { reviewPack } from "../plans/changes-fixtures";
import { datedReminderFixture, emptyDateDerivation } from "./reminder-fixtures";

type Fixture = Awaited<ReturnType<typeof datedReminderFixture>>;
const start = new Date("2026-11-25T12:00:00Z");
let clock: Date;
let elapsed: number;
let app: Awaited<ReturnType<typeof resetApp>>;
let release = 5000;
const at = (value: string) => { clock = new Date(value); vi.setSystemTime(clock); };
const advance = (ms: number) => { elapsed += ms; at(new Date(clock.getTime() + ms).toISOString()); };
const worker = () => runNotificationWorker({ transport: app.mailer, now: () => clock, elapsed: () => elapsed, random: () => 0, wait: async ms => { advance(ms); } });
const deps = () => ({ evaluate: (tx: Parameters<typeof evaluateReminder>[0], row: Parameters<typeof evaluateReminder>[1]) => evaluateReminder(tx, row, clock), transport: app.mailer, now: () => clock });

async function group(f: Fixture) {
  const [pref] = await f.db.select().from(notificationPreferences).where(and(eq(notificationPreferences.searchId, f.searchId), eq(notificationPreferences.userId, f.owner.id)));
  return f.db.transaction(tx => readReminderGroup(tx, pref.id, clock));
}
async function queue(f: Fixture) {
  const selected = await group(f);
  expect(selected?.opportunities).toHaveLength(1);
  const envelope = await queueDailyEnvelope(selected!, deps());
  expect(envelope).not.toBeNull();
  const [opportunity] = await f.db.select().from(notificationOpportunities).where(eq(notificationOpportunities.stepId, f.steps[0].id));
  expect(opportunity).toBeDefined();
  return { envelope: envelope!, opportunity };
}
function generatedFields(): GeneratedFields {
  return { title: "PRIVATE-GENERATED-TITLE", reason: "PRIVATE-GENERATED-REASON", ownerRole: "buyer", domain: "general", source: { kind: "manual", url: null, quote: null, locator: null, ruleId: null, ruleVersion: null }, fullText: "PRIVATE-GENERATED-DETAIL", inputReferences: [], asOf: start.toISOString(), asOfZone: "UTC", templateVerifiedOn: null, askRole: null, order: 1, requiredDocumentCode: null };
}
async function origin(f: Fixture, contextKey = "household", phase: "under_contract" | "post_close" = "under_contract") {
  await f.db.insert(planStepOrigins).values({ planId: f.plan.id, stepId: f.steps[0].id, contextKey, semanticKey: "manual", originKind: "national", phase, inputHash: "a".repeat(64), generatedFields: generatedFields() });
}
async function property(f: Fixture, pack: StatePack = reviewPack()) {
  const [initial] = await f.db.insert(homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://example.com/lifecycle-home", canonicalUrl: "https://example.com/lifecycle-home", savedByUserId: f.owner.id, addressLine: "1 Private Fixture St", city: "Philadelphia", state: "PA", zip: "19107" }).returning();
  const [home] = await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(initial), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia", jurisdictionLookup: { ...newLookup(clock.getTime()), status: "partial", resolvedAt: clock.toISOString() } }).where(eq(homes.id, initial.id)).returning();
  const intake = emptyIntake(); intake.contextHomeId = home.id;
  await f.db.update(plans).set({ facts: { intake } }).where(eq(plans.id, f.plan.id));
  vi.spyOn(generationEvidence, "load").mockImplementation(async () => ({ packs: [pack], checks: [] }));
  return { home, pack };
}
async function confirmedDate(f: Fixture) {
  const [step] = await f.db.select().from(steps).where(eq(steps.id, f.steps[0].id));
  await f.db.delete(planEvents).where(eq(planEvents.stepId, step.id));
  const source = { kind: step.sourceKind, url: step.sourceUrl, documentId: step.sourceDocumentId, ruleKey: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion };
  await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: step.id, actorUserId: f.owner.id, actorRole: "buyer", event: "step.date_confirmed", createdAt: clock,
    payload: { contextKey: "household", semanticKey: "manual", newDate: step.dueOn, newDerivation: emptyDateDerivation, sourceReferences: { old: source, new: source } } });
}
async function warningFixture(kind: "missing" | "changed" | "retired" | "overdue", evidence: "manual" | "confirmed", successorEffectiveFrom?: string) {
  const f = await datedReminderFixture(1, `warning-${kind}-${evidence}@example.com`, "2026-11-25");
  const pack = reviewPack();
  const rule = pack.rules[0];
  rule.ruleId = `PA.reminder.${crypto.randomUUID()}`;
  rule.effect = { kind: "task", label: "PRIVATE-RULE-LABEL", requiredDocumentCode: null };
  pack.release = ++release;
  const sourceId = `lifecycle-${crypto.randomUUID()}`;
  pack.sources[0].sourceId = sourceId;
  for (const citation of rule.citations) citation.sourceId = sourceId;
  if (kind === "retired") rule.status = "retired";
  if (kind === "changed") pack.rules.push({ ...structuredClone(rule), version: 2, ...(successorEffectiveFrom ? { effectiveFrom: successorEffectiveFrom } : {}) });
  const { home } = await property(f, pack);
  await f.db.update(steps).set({ sourceKind: "state_rule", sourceUrl: "https://example.com/public-rule", sourceQuote: "PRIVATE-QUOTE-CANARY", sourceRuleKey: rule.ruleId, sourceRuleVersion: "1" }).where(eq(steps.id, f.steps[0].id));
  if (kind !== "missing") {
    await f.db.transaction(async tx => {
      const [releaseRow] = await tx.insert(statePackReleases).values({ state: "PA", release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: createHash("sha256").update(canonicalJson(pack)).digest("hex") }).returning();
      await tx.insert(stateRules).values({ ruleId: rule.ruleId, effectiveAt: rule.effectiveAt });
      await tx.insert(stateRuleVersions).values({ ruleId: rule.ruleId, version: 1, envelope: rule, contentHash: ruleContentHash(rule), packId: releaseRow.id, origin: "import" });
      const source = pack.sources[0], snapshot = source.snapshots[0];
      await tx.insert(ruleSources).values({ sourceId, canonicalUrl: "https://example.com/public-rule", publisher: "Fixture", rights: "permitted_public", permissionNotes: "Synthetic evidence only", allowedHost: "example.com", allowedPath: "/public-rule", health: "healthy", intervalDays: 30,
        lastSuccessAt: new Date(clock.getTime() - (kind === "overdue" ? 31 : 10) * 86400000), nextDueAt: new Date(clock.getTime() + (kind === "overdue" ? -1 : 20) * 86400000) });
      await tx.insert(ruleSourceSnapshots).values({ sourceId, hash: snapshot.hash, normalizedText: snapshot.text, fetchedAt: clock, pageMap: [] });
      await tx.insert(ruleVersionSources).values({ ruleId: rule.ruleId, version: 1, sourceId, snapshotHash: snapshot.hash, quote: rule.citations[0].quote, locator: rule.citations[0].locator });
    });
  }
  if (evidence === "confirmed") await confirmedDate(f);
  return { ...f, home, pack, rule, sourceId };
}

describe("docs/specs/notifications.md — real reminder lifecycle acceptance", () => {
  beforeEach(async () => {
    clock = new Date(start); elapsed = 0;
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(clock);
    app = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook-secret");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    await app.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", generation: 1 });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("done excludes a queued opportunity; reopening before discovery permits its first email", async () => {
    const f = await datedReminderFixture(1);
    const selected = await queue(f);
    expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "complete")).toMatchObject({ ok: true });
    expect(await group(f)).toBeNull();
    expect(await f.db.transaction(tx => evaluateReminder(tx, selected.opportunity, clock))).toBeNull();
    // Discovery is deliberately still unstarted: after a completed batch, a
    // reopen is eligible but is not newly discovered until the next batch.
    expect(app.mailer.sent).toHaveLength(0);
    expect(await f.db.select().from(mailAttempts)).toEqual([]);
    expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "reopen")).toMatchObject({ ok: true });
    expect((await group(f))?.opportunities).toHaveLength(1);
    expect((await worker()).accepted).toBe(1);
    expect(app.mailer.sent).toHaveLength(1);
    const rows = await f.db.select().from(notificationOpportunities);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ id: selected.opportunity.id, attemptedAt: expect.any(Date), state: "accepted" });
  });

  it("accepted then done/reopen cannot resend the same local opportunity in a new UTC batch", async () => {
    at("2026-11-25T23:55:00Z");
    const f = await datedReminderFixture(1); await property(f);
    expect((await worker()).accepted).toBe(1);
    const [accepted] = await f.db.select().from(notificationOpportunities);
    expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "complete")).toMatchObject({ ok: true });
    advance(6 * 60000);
    expect(clock.toISOString().slice(0, 10)).toBe("2026-11-26");
    expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "reopen")).toMatchObject({ ok: true });
    expect((await group(f))?.opportunities).toMatchObject([{ dueOn: "2026-11-25", lead: 0 }]);
    expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toHaveLength(1);
    expect(await f.db.select().from(notificationOpportunities)).toEqual([accepted]);
    expect(await f.db.select().from(notificationDeliveries)).toHaveLength(1);
    expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
  });

  it("date A→B→A cannot reset its attempted key even after the UTC daily envelope changes", async () => {
    at("2026-11-25T23:55:00Z");
    const f = await datedReminderFixture(1); await property(f);
    expect((await worker()).accepted).toBe(1);
    const [accepted] = await f.db.select().from(notificationOpportunities);
    expect(await updateStep(f.owner.id, f.searchId, f.steps[0].id, { dueOn: "2026-11-26" })).toMatchObject({ ok: true });
    expect(await f.db.transaction(tx => evaluateReminder(tx, accepted, clock))).toBeNull();
    advance(6 * 60000);
    expect(await updateStep(f.owner.id, f.searchId, f.steps[0].id, { dueOn: "2026-11-25" })).toMatchObject({ ok: true });
    expect((await group(f))?.opportunities).toMatchObject([{ dueOn: "2026-11-25", lead: 0 }]);
    expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toHaveLength(1);
    expect(await f.db.select().from(notificationOpportunities)).toEqual([accepted]);
    expect(await f.db.select().from(notificationDeliveries)).toHaveLength(1);
    expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
  });

  it("expires queued unsent work without catch-up, including a later reopen", async () => {
    const f = await datedReminderFixture(1); const selected = await queue(f);
    at("2026-11-26T12:00:00Z");
    expect(await group(f)).toBeNull();
    expect(await f.db.transaction(tx => evaluateReminder(tx, selected.opportunity, clock))).toBeNull();
    expect((await worker()).accepted).toBe(0);
    expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "complete")).toMatchObject({ ok: true });
    expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "reopen")).toMatchObject({ ok: true });
    expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toEqual([]); expect(await f.db.select().from(mailAttempts)).toEqual([]);
    expect((await f.db.select().from(notificationOpportunities))[0]).toMatchObject({ id: selected.opportunity.id, state: "skipped", attemptedAt: null });
  });

  it.each(["superseded", "dismissed", "earlier", "inactive_context"] as const)("excludes %s generated work at discovery and before attempting a queued email", async state => {
    const f = await datedReminderFixture(1);
    let contextKey = "household";
    if (state === "inactive_context") { const { home } = await property(f); contextKey = `home:${home.id}:${addressKey(home)}`; }
    await origin(f, contextKey);
    const selected = await queue(f);
    if (state === "inactive_context") await f.db.update(plans).set({ facts: { intake: emptyIntake() } }).where(eq(plans.id, f.plan.id));
    else await f.db.update(planStepOrigins).set(state === "superseded" ? { supersededAt: clock } : state === "dismissed" ? { dismissedAt: clock } : { earlierAt: clock }).where(eq(planStepOrigins.stepId, f.steps[0].id));
    const stepsBefore = await f.db.select().from(steps), eventsBefore = await f.db.select().from(planEvents), originsBefore = await f.db.select().from(planStepOrigins);
    expect(await group(f)).toBeNull();
    expect(await f.db.transaction(tx => evaluateReminder(tx, selected.opportunity, clock))).toBeNull();
    expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toEqual([]); expect(await f.db.select().from(mailAttempts)).toEqual([]);
    expect(await f.db.select().from(steps)).toEqual(stepsBefore);
    expect(await f.db.select().from(planEvents)).toEqual(eventsBefore);
    expect(await f.db.select().from(planStepOrigins)).toEqual(originsBefore);
  });

  it("termination invalidates a queued Deal opportunity", async () => {
    const f = await datedReminderFixture(1);
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: "2026-11-01" }).returning();
    await f.db.update(steps).set({ dealId: deal.id }).where(eq(steps.id, f.steps[0].id));
    const selected = await queue(f);
    await f.db.update(deals).set({ status: "terminated", terminatedOn: "2026-11-25" }).where(eq(deals.id, deal.id));
    expect(await group(f)).toBeNull();
    expect(await f.db.transaction(tx => evaluateReminder(tx, selected.opportunity, clock))).toBeNull();
    expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toEqual([]); expect(await f.db.select().from(mailAttempts)).toEqual([]);
  });

  it("closing preserves an actionable post-close Step and never replays an accepted reminder", async () => {
    const f = await datedReminderFixture(1);
    const [deal] = await f.db.insert(deals).values({ planId: f.plan.id, homeSnapshot: { addressLine: null, city: null, state: null, zip: null }, status: "under_contract", effectiveOn: "2026-11-01" }).returning();
    await f.db.update(steps).set({ dealId: deal.id }).where(eq(steps.id, f.steps[0].id));
    await origin(f, "household", "post_close");
    expect((await group(f))?.opportunities).toHaveLength(1);
    await f.db.update(deals).set({ status: "closed", closedOn: "2026-11-25" }).where(eq(deals.id, deal.id));
    expect((await group(f))?.opportunities).toHaveLength(1);
    expect((await worker()).accepted).toBe(1);
    expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toHaveLength(1); expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
  });

  it.each(["proposal", "legacy"] as const)("does not promote a %s date into a reminder", async kind => {
    const f = await datedReminderFixture(1);
    if (kind === "legacy") await f.db.delete(planEvents).where(eq(planEvents.stepId, f.steps[0].id));
    else {
      await f.db.update(steps).set({ dueOn: null }).where(eq(steps.id, f.steps[0].id));
      await origin(f);
      await f.db.update(planStepOrigins).set({ dateProposal: { on: "2026-11-25", inputHash: "b".repeat(64), ruleVersion: "1", convention: { schemaVersion: 1, inputs: {}, propertyZone: null, computedUtc: null, absoluteDate: null, period: period() } } }).where(eq(planStepOrigins.stepId, f.steps[0].id));
    }
    expect(await group(f)).toBeNull(); expect((await worker()).accepted).toBe(0);
    expect(app.mailer.sent).toEqual([]); expect(await f.db.select().from(notificationOpportunities)).toEqual([]); expect(await f.db.select().from(mailAttempts)).toEqual([]);
  });

  it("keeps New York rule selection and a frozen day-of retry stable across UTC midnight", async () => {
    at("2026-11-25T23:55:00Z");
    const f = await warningFixture("changed", "manual", "2026-11-26");
    expect(f.rule).toMatchObject({ version: 1, effectiveAt: "as_of" });
    expect(f.rule.effectiveFrom! < "2026-11-25").toBe(true);
    expect(f.pack.rules[1]).toMatchObject({ version: 2, effectiveAt: "as_of", effectiveFrom: "2026-11-26" });
    const initial = await group(f);
    expect(initial?.opportunities).toMatchObject([{ dueOn: "2026-11-25", lead: 0, zone: "America/New_York", warning: false, expiresAt: new Date("2026-11-26T05:00:00Z") }]);
    const selected = await queue(f);
    const send = vi.spyOn(app.mailer, "send");
    app.mailer.outcomes.push(new MailFailure("server", 65 * 60_000));
    expect(await worker()).toMatchObject({ code: "deferred", attempts: 1, accepted: 0 });
    const [frozen] = await f.db.select().from(notificationDeliveries);
    expect(frozen).toMatchObject({ state: "pending", firstAttemptAt: expect.any(Date), retryAt: new Date("2026-11-26T01:00:00Z"), counts: { today: 1, warnings: 0 } });
    expect(app.mailer.sent).toHaveLength(0);
    expect(send).toHaveBeenCalledTimes(1);
    const frozenMail = structuredClone(send.mock.calls[0][0]);

    at("2026-11-26T01:00:00Z");
    const view = await f.db.transaction(tx => readReminderStep(tx, f.owner.id, f.searchId, f.steps[0].id, clock));
    expect(view?.date.zone).toBe("America/New_York");
    const localToday = new Intl.DateTimeFormat("en-CA", { timeZone: view!.date.zone!, year: "numeric", month: "2-digit", day: "2-digit" }).format(clock);
    expect(localToday).toBe("2026-11-25");
    expect(selectRuleVersion(f.pack.rules, toRulesFacts(view!.ctx.plan.facts, f.home, f.pack), localToday)?.selected?.version).toBe(1);
    const current = await group(f);
    expect.soft(current?.opportunities).toMatchObject([{ warning: false, dueOn: "2026-11-25", lead: 0, expiresAt: new Date("2026-11-26T05:00:00Z") }]);
    expect.soft(current?.opportunities[0].fingerprint).toBe(selected.opportunity.fingerprint);
    expect.soft(await f.db.transaction(tx => evaluateReminder(tx, selected.opportunity, clock))).toEqual({ fingerprint: selected.opportunity.fingerprint });
    expect(await worker()).toEqual({ code: "ok", groups: 0, firstAttempts: 0, attempts: 1, accepted: 1 });
    expect(app.mailer.sent).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toEqual(frozenMail);
    expect(frozenMail.idempotencyKey).toBe(frozen.id);
    expect((await f.db.select().from(notificationDeliveries))[0]).toMatchObject({ id: frozen.id, state: "accepted", attemptCount: 2,
      batchOn: frozen.batchOn, firstAttemptAt: frozen.firstAttemptAt, signingIssuedAt: frozen.signingIssuedAt,
      signingKeyVersion: frozen.signingKeyVersion, counts: frozen.counts, fingerprint: frozen.fingerprint });
    expect(await f.db.select().from(mailAttempts)).toHaveLength(2);

    // RLT-166 permits the still-valid frozen retry before 10:00 UTC without
    // discovery. Later expiry cannot resend it or downgrade its acceptance.
    at("2026-11-26T10:00:00Z");
    expect(await group(f)).toBeNull();
    expect(await f.db.transaction(tx => evaluateReminder(tx, selected.opportunity, clock))).toBeNull();
    expect(await worker()).toMatchObject({ code: "ok", attempts: 0, accepted: 0 });
    expect(app.mailer.sent).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await f.db.select().from(notificationDeliveries))[0]).toMatchObject({ id: frozen.id, state: "accepted", attemptCount: 2 });
    expect((await f.db.select().from(notificationOpportunities))[0]).toMatchObject({ id: selected.opportunity.id, state: "accepted" });
    expect(await f.db.select().from(mailAttempts)).toHaveLength(2);
  });

  it.each((["missing", "changed", "retired", "overdue"] as const).flatMap(kind => (["manual", "confirmed"] as const).map(evidence => [kind, evidence] as const)))("qualifies %s RULES warning on a %s saved date without cancelling it", async (kind, evidence) => {
    const f = await warningFixture(kind, evidence);
    const stepsBefore = await f.db.select().from(steps), datesBefore = await f.db.select().from(planEvents);
    expect((await group(f))?.opportunities).toMatchObject([{ warning: true, dueOn: "2026-11-25", lead: 0 }]);
    // Establish that each actual warning condition, rather than an accidentally
    // absent pin/source, is responsible; these changes never touch the Plan.
    if (kind === "changed") {
      const successor = f.pack.rules.pop()!;
      expect((await group(f))?.opportunities).toMatchObject([{ warning: false }]);
      f.pack.rules.push(successor);
    } else if (kind === "retired") {
      f.rule.status = "AI-drafted";
      expect((await group(f))?.opportunities).toMatchObject([{ warning: false }]);
      f.rule.status = "retired";
    } else if (kind === "overdue") {
      await f.db.update(ruleSources).set({ lastSuccessAt: clock, nextDueAt: new Date(clock.getTime() + 30 * 86400000) }).where(eq(ruleSources.sourceId, f.sourceId));
      expect((await group(f))?.opportunities).toMatchObject([{ warning: false }]);
      await f.db.update(ruleSources).set({ lastSuccessAt: new Date(clock.getTime() - 31 * 86400000), nextDueAt: new Date(clock.getTime() - 86400000) }).where(eq(ruleSources.sourceId, f.sourceId));
    }
    expect((await worker()).accepted).toBe(1);
    expect(app.mailer.sent).toHaveLength(1);
    const mail = app.mailer.sent[0];
    expect(mail.text).toContain("Verify sources and dates in your Plan with your professional");
    expect(mail.html).toContain("Verify sources and dates in your Plan with your professional");
    expect(mail.text).toContain("Due today in your Plan: 1 step");
    expect(JSON.stringify(mail)).not.toContain("PRIVATE-");
    expect(await f.db.select().from(steps)).toEqual(stepsBefore); expect(await f.db.select().from(planEvents)).toEqual(datesBefore);
    expect((await f.db.select().from(notificationOpportunities))[0]).toMatchObject({ warning: true, state: "accepted", attemptedAt: expect.any(Date) });
  });
});
