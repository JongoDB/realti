import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, lt, notInArray, sql } from "drizzle-orm";
import { getDb, type AppDatabase } from "../db/client";
import { homes, notificationWarningObservations as observations, plans, planStepOrigins, ruleSources, ruleVersionSources, searches, statePackReleases, stateRuleVersions, steps } from "../db/schema";
import { lockSearchFence } from "../data-rights/guards";
import { planContext, stepVisible, type Context } from "../deals/context";
import { isHousehold } from "../roles";
import { databaseNow } from "../email/meter";
import type { DomainTx } from "../plans/commands";
import { readPlanHome } from "../plans/context-home";
import { generationEvidence } from "../plans/evidence";
import { stepReadOnlyReason } from "../plans/lifecycle";
import { contextKey } from "../plans/proposals";
import { currentJurisdictions } from "../jurisdictions/model";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { captureBarrier, journalChange } from "./capture";
import { notificationWarningKinds, notificationWarningState } from "./warning-state";
import { logEvent } from "../log";
import { notificationScanStart } from "./scan-order";

export type WarningBatchOptions = { db?: AppDatabase; now?: Date; limit?: number; cursor?: string | null; continueScan?: () => boolean;
  excludePlanIds?: readonly string[] };
export type WarningBatchResult = { code: "ok" | "disabled" | "deferred"; cursor: string | null; complete: boolean;
  plans: number; steps: number; changes: number; baselineSteps: number; failedPlans: number; failedPlanIds: string[] };
class ScanInterrupted extends Error {}

const renderMode = () => Object.assign(new Set<string>(), { render: true });
const clock = (tx: DomainTx, now?: Date) => now ? Promise.resolve(now) : databaseNow(tx);
const stepBatchLimit = 100;
const emptyStats = () => ({ steps: 0, changes: 0, baselineSteps: 0, remaining: false, interrupted: false });
function observationWindow(now: Date) {
  const start = now.toISOString().slice(0, 10) + "T00:00:00.000Z";
  return { start, end: new Date(Date.parse(start) + 86400000).toISOString() };
}
async function captureTransaction<T>(db: AppDatabase, work: (tx: DomainTx) => Promise<T>) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='2s'`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    return work(tx);
  });
}

/** No authorization or warning result is cached across Plan transactions. */
async function observePlan(tx: DomainTx, planId: string, options: WarningBatchOptions) {
  const state = await captureBarrier(tx); // MUST precede every ordinary domain lock.
  if (!state) return null;
  const check = () => { if (options.continueScan && !options.continueScan()) throw new ScanInterrupted(); };
  check();
  const [target] = await tx.select({ searchId: plans.searchId }).from(plans).where(eq(plans.id, planId));
  if (!target) return emptyStats();
  const actor = await tx.execute<{ id: string }>(sql`select user_id as id from memberships
    where search_id=${target.searchId} and removed_at is null and role in ('buyer','partner')
    order by case when role='buyer' then 0 else 1 end,id limit 1`);
  if (!actor.rows[0] || !await lockSearchFence(tx, actor.rows[0].id, target.searchId)) return emptyStats();
  const [locked] = await tx.select().from(plans).where(eq(plans.id, planId)).for("update");
  if (!locked) return emptyStats();
  const now = await clock(tx, options.now);
  const { start, end } = observationWindow(now);
  const counters = emptyStats();
  const stepProgress = sql`(select max(o.observed_at) from notification_warning_observations o
    where o.step_id=${steps.id} and o.capture_generation=${state.generation})`;
  const pending = await tx.select().from(steps).where(and(eq(steps.planId, planId), eq(steps.sourceKind, "state_rule"),
    sql`(select count(*) from notification_warning_observations o where o.step_id=${steps.id} and o.capture_generation=${state.generation}
      and o.observed_at>=${start}::timestamptz and o.observed_at<${end}::timestamptz)<4`))
    .orderBy(sql`${stepProgress} asc nulls first`, steps.id).limit(stepBatchLimit + 1);
  const rows = pending.slice(0, stepBatchLimit);
  counters.remaining = pending.length > stepBatchLimit;
  if (!rows.length) return counters;
  const ids = rows.map(step => step.id);
  const originRows = await tx.select().from(planStepOrigins).where(and(eq(planStepOrigins.planId, planId), inArray(planStepOrigins.stepId, ids)));
  const originByStep = new Map(originRows.map(origin => [origin.stepId, origin]));
  const originHomeIds = [...new Set(originRows.flatMap(origin => {
    const id = /^home:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}):[a-f0-9]{64}$/.exec(origin.contextKey)?.[1];
    return id ? [id] : [];
  }))];
  const originHomes = originHomeIds.length ? await tx.select().from(homes)
    .where(and(eq(homes.searchId, target.searchId), inArray(homes.id, originHomeIds))) : [];
  const homeByContext = new Map(originHomes.map(home => [contextKey(home), home]));
  const previousRows = await tx.select().from(observations).where(inArray(observations.stepId, ids));
  const oldByStep = new Map<string, typeof previousRows>();
  for (const row of previousRows) { const old = oldByStep.get(row.stepId) ?? []; old.push(row); oldByStep.set(row.stepId, old); }
  const contexts = new Map<string | null, Context | null>();
  const base = await planContext(tx, actor.rows[0].id, target.searchId, null, renderMode(), true);
  if (!base.ok || !isHousehold(base.role)) return emptyStats();
  contexts.set(null, base);
  const home = await readPlanHome(tx, base);
  const pins = await tx.selectDistinct({ state: statePackReleases.state }).from(steps)
    .innerJoin(stateRuleVersions, and(eq(stateRuleVersions.ruleId, steps.sourceRuleKey), eq(sql`${stateRuleVersions.version}::text`, steps.sourceRuleVersion)))
    .innerJoin(statePackReleases, eq(statePackReleases.id, stateRuleVersions.packId)).where(inArray(steps.id, ids));
  const evidence = await generationEvidence.load(tx, pins[0]?.state ?? null);
  const byState = new Map<string | null, typeof evidence>([[pins[0]?.state ?? null, evidence]]);
  const overdue = await tx.select({ ruleId: ruleVersionSources.ruleId, version: ruleVersionSources.version }).from(ruleVersionSources)
    .innerJoin(ruleSources, eq(ruleSources.sourceId, ruleVersionSources.sourceId))
    .innerJoin(steps, and(inArray(steps.id, ids), eq(steps.sourceRuleKey, ruleVersionSources.ruleId), eq(steps.sourceRuleVersion, sql`${ruleVersionSources.version}::text`)))
    .where(lt(ruleSources.nextDueAt, now));
  const overduePins = new Set(overdue.map(pin => `${pin.ruleId}@${pin.version}`));
  for (const step of rows) {
    if (options.continueScan && !options.continueScan()) return { ...counters, interrupted: true, remaining: true };
    let ctx = contexts.get(step.dealId);
    if (ctx === undefined) {
      const result = await planContext(tx, actor.rows[0].id, target.searchId, step.dealId, renderMode(), true);
      ctx = result.ok && isHousehold(result.role) ? result : null;
      contexts.set(step.dealId, ctx);
    }
    if (!ctx) continue;
    const visible = await stepVisible(tx, ctx, step);
    const actionable = visible && ctx.deal?.status !== "terminated" && !await stepReadOnlyReason(tx, ctx, step,
      { planId, stepId: step.id, origin: originByStep.get(step.id) ?? null, home });
    const origin = originByStep.get(step.id);
    // Match Plan's source presentation even while this origin is inactive.
    // Lifecycle admission above deliberately retains the active Plan home.
    const warningHome = origin && origin.contextKey !== "household" ? homeByContext.get(origin.contextKey) ?? null : home;
    const stateCode = warningHome ? currentJurisdictions(warningHome).jurisdictionState : null;
    // The trusted loader returns exact-pin status and calendar invalidation.
    if (!byState.has(stateCode)) byState.set(stateCode, await generationEvidence.load(tx, stateCode));
    const loaded = byState.get(stateCode)!;
    const packs = [...new Map([...evidence.packs, ...loaded.packs].map(pack => [`${pack.state}@${pack.release}`, pack])).values()];
    const declarations = [...new Map([...packs].filter(pack => pack.state === stateCode).sort((a, b) => a.release - b.release)
      .flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
    const current = notificationWarningState({ ruleId: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion,
      packs, facts: toRulesFacts(ctx.plan.facts, warningHome, { facts: declarations }), now, overduePins });
    const old = oldByStep.get(step.id) ?? [];
    const missingRevision = notificationWarningState({ ruleId: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion, packs: [], facts: {}, now, overduePins: new Set() }).evidenceRevision;
    const baseline = old.length !== notificationWarningKinds.length || old.some(row => row.captureGeneration !== state.generation)
      || (current.onFile && old.some(row => row.evidenceRevision === missingRevision));
    let changes = 0;
    await tx.execute(sql`savepoint notification_warning_step`);
    try {
      for (const kind of notificationWarningKinds) {
      check();
      const previous = old.find(row => row.warningKind === kind);
      const present = current.warnings.includes(kind);
      const changed = !baseline && previous!.present !== present;
      if (changed && actionable && current.onFile) {
        await journalChange(tx, state, { searchId: target.searchId, kind: present ? "warning.added" : "warning.removed",
          originId: randomUUID(), stepId: step.id, warningKind: kind, actorUserId: null });
        changes++;
      }
      const values = { present, evidenceRevision: current.evidenceRevision, captureGeneration: state.generation,
        revision: baseline ? 0 : previous!.revision + Number(changed), firstObservedAt: baseline ? now : previous!.firstObservedAt, observedAt: now };
      if (previous) {
        const updated = await tx.update(observations).set(values).where(and(eq(observations.stepId, step.id), eq(observations.warningKind, kind),
          eq(observations.captureGeneration, previous.captureGeneration), eq(observations.revision, previous.revision))).returning({ id: observations.stepId });
        if (!updated.length) throw new Error("warning_observation_conflict");
      } else await tx.insert(observations).values({ stepId: step.id, warningKind: kind, ...values });
      }
      check();
      await tx.execute(sql`release savepoint notification_warning_step`);
    } catch (error) {
      if (!(error instanceof ScanInterrupted)) throw error;
      await tx.execute(sql`rollback to savepoint notification_warning_step`);
      await tx.execute(sql`release savepoint notification_warning_step`);
      return { ...counters, interrupted: true, remaining: true };
    }
    counters.changes += changes;
    if (baseline) counters.baselineSteps++;
    counters.steps++;
  }
  return counters;
}

/** Capture runs independently of all delivery configuration and optional-mail flags. */
export async function observeWarningBatch(options: WarningBatchOptions = {}): Promise<WarningBatchResult> {
  const db = options.db ?? getDb();
  const limit = options.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("warning_batch_limit");
  const result: WarningBatchResult = { code: "ok", cursor: options.cursor ?? null, complete: false, plans: 0, steps: 0, changes: 0, baselineSteps: 0,
    failedPlans: 0, failedPlanIds: [] };
  const candidates = await captureTransaction(db, async tx => {
    const state = await captureBarrier(tx);
    if (!state) return null;
    const now = await clock(tx, options.now);
    const { start, end } = observationWindow(now);
    const scanStart = notificationScanStart(now.toISOString().slice(0, 10));
    const planProgress = sql`(select max(o.observed_at) from notification_warning_observations o
      inner join steps s on s.id=o.step_id where s.plan_id=${plans.id} and s.source_kind='state_rule'
      and o.capture_generation=${state.generation})`;
    return tx.select({ id: plans.id }).from(plans).innerJoin(searches, eq(searches.id, plans.searchId))
      .where(and(isNull(searches.deletionRequestId),
        options.excludePlanIds?.length ? notInArray(plans.id, [...options.excludePlanIds]) : undefined,
        sql`exists(select 1 from memberships m where m.search_id=${plans.searchId} and m.removed_at is null and m.role in ('buyer','partner'))`,
        sql`exists(select 1 from steps s where s.plan_id=${plans.id} and s.source_kind='state_rule' and
          (select count(*) from notification_warning_observations o where o.step_id=s.id and o.capture_generation=${state.generation}
            and o.observed_at>=${start}::timestamptz and o.observed_at<${end}::timestamptz)<4)`))
      // Durable staleness wins. Equally unseen Plans rotate at the same UTC
      // date-derived UUID boundary as discovery, including repeated failures.
      .orderBy(sql`${planProgress} asc nulls first`,
        sql`case when ${planProgress} is null and ${plans.id}<${scanStart}::uuid then 1 else 0 end`, plans.id).limit(limit + 1);
  });
  if (!candidates) return { ...result, code: "disabled", complete: true };
  try {
    for (const candidate of candidates.slice(0, limit)) {
      if (options.continueScan && !options.continueScan()) throw new ScanInterrupted();
      let observed: Awaited<ReturnType<typeof observePlan>>;
      try { observed = await captureTransaction(db, tx => observePlan(tx, candidate.id, options)); }
      catch (error) {
        if (error instanceof ScanInterrupted) throw error;
        result.failedPlans++; result.failedPlanIds.push(candidate.id); result.code = "deferred";
        // No raw exception, identity, SQL or source metadata enters observability.
        await logEvent({ event: "notification.failed", msg: "", code: "unknown" });
        continue;
      }
      if (!observed) return { ...result, code: "disabled" };
      if (observed.steps || !observed.remaining) result.plans++;
      result.steps += observed.steps; result.changes += observed.changes; result.baselineSteps += observed.baselineSteps;
      if (observed.remaining) return { ...result, code: "deferred" };
      result.cursor = candidate.id;
    }
  } catch (error) {
    if (!(error instanceof ScanInterrupted)) throw error;
    return { ...result, code: "deferred" };
  }
  result.complete = candidates.length <= limit;
  return result;
}
