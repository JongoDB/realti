import "server-only";
import { and, eq, lt, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { documents, notificationPreferences, notificationRuntime, planStepOrigins, ruleSources, ruleVersionSources,
  statePackReleases, stateRuleVersions, type NotificationDigestCounts } from "../db/schema";
import { documentVisible, projectStep, stepAccess } from "../deals/access";
import { uuidPattern } from "../deals/context";
import { currentJurisdictions } from "../jurisdictions/model";
import type { DomainTx } from "../plans/commands";
import { readPlanHome } from "../plans/context-home";
import { readStepDateStates } from "../plans/date-state";
import { generationEvidence } from "../plans/evidence";
import { stepReadOnlyReason } from "../plans/lifecycle";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { countDigestEvents } from "./digest";
import { reconcileDigestAccess } from "./digest-access";
import { readDigestCandidates, type DigestSourceCursor, type DigestSourceRef } from "./digest-sources";
import { checkDigestScan, digestWindow, latestTimestamp, timestampKey } from "./digest-window";
import { digestFooterReady, type DigestFooterRuntime } from "./footer";
import { accessEpochKey, notificationAccess } from "./preferences";
import { getReminderView, type ReminderView } from "./reminder-view";
import { notificationWarningState, type NotificationWarningKind } from "./warning-state";
import { digestCopy } from "../copy/notifications";

/** Reuse reminder service health; only digest capture/footer readiness is extra. */
export function digestDeliveryHealth(base: ReminderView["service"], runtime: DigestFooterRuntime | null | undefined): ReminderView["service"] {
  return base === "unavailable" || !digestFooterReady(runtime) ? "unavailable" : base;
}

export type DigestStepDetail = {
  title: string; dueOn: string | null; warnings: NotificationWarningKind[];
  source: { kind: "manual" | "state_rule" | "document"; available: boolean; url: string | null; quote: string | null;
    locator: string | null; documentTitle: string | null; pin: { ruleId: string; version: string } | null;
    status: string | null; verifiedAt: string | null; asOf: string | null; askRole: string };
};
export type DigestFeedEntry = { category: keyof NotificationDigestCounts; count: number; occurredAt: string;
  href: string | null; detail: DigestStepDetail | null };
export type DigestFeedWindow = { start: string; end: string; current: boolean; partial: boolean;
  counts: NotificationDigestCounts; entries: DigestFeedEntry[] };
export type DigestView = { reminder: ReminderView; digest: boolean; service: ReminderView["service"];
  coverage: "not_on_file" | "gap"; asOf: string; feed: { status: "ready" | "unavailable" | "error"; windows: DigestFeedWindow[] } };

type EvidenceCache = Map<string | null, ReturnType<typeof generationEvidence.load>>;

/** CORE read mode and document authorization precede this explicit whitelist.
 * No search DTO, private derivation, person or assignment metadata is returned. */
export async function readDigestStepDetail(tx: DomainTx, actor: string, searchId: string, stepId: string, now: Date, evidenceCache: EvidenceCache = new Map()): Promise<DigestStepDetail | null> {
  const access = await stepAccess(tx, actor, searchId, stepId, "read", Object.assign(new Set<string>(), { render: true }));
  if (!access.ok || access.ctx.deal?.status === "terminated" || await stepReadOnlyReason(tx, access.ctx, access.step)) return null;
  const { ctx, step } = access;
  const safe = await projectStep(tx, ctx, step);
  const date = (await readStepDateStates(tx, ctx, [step])).get(step.id);
  const [origin] = await tx.select({ fields: planStepOrigins.generatedFields }).from(planStepOrigins)
    .where(and(eq(planStepOrigins.planId, ctx.plan.id), eq(planStepOrigins.stepId, step.id)));
  let documentTitle: string | null = null;
  if (safe.sourceAvailable && safe.sourceDocumentId) {
    const [document] = await tx.select().from(documents).where(eq(documents.id, safe.sourceDocumentId));
    if (document && await documentVisible(tx, ctx, document)) documentTitle = document.title;
    else return null;
  }
  let warnings: NotificationWarningKind[] = [], status: string | null = null, verifiedAt: string | null = null, askRole = "agent or attorney";
  if (step.sourceKind === "state_rule") {
    const home = await readPlanHome(tx, ctx);
    const [pin] = await tx.select({ state: statePackReleases.state }).from(stateRuleVersions)
      .innerJoin(statePackReleases, eq(statePackReleases.id, stateRuleVersions.packId))
      .where(and(eq(stateRuleVersions.ruleId, step.sourceRuleKey!), eq(sql`${stateRuleVersions.version}::text`, step.sourceRuleVersion!))).limit(1);
    const state = (home ? currentJurisdictions(home).jurisdictionState : null) ?? pin?.state ?? null;
    let loading = evidenceCache.get(state);
    if (!loading) { loading = generationEvidence.load(tx, state); evidenceCache.set(state, loading); }
    const loaded = await loading;
    const declarations = [...new Map(loaded.packs.filter(pack => pack.state === state).sort((a, b) => a.release - b.release)
      .flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
    const overdue = await tx.select({ source: ruleVersionSources.sourceId }).from(ruleVersionSources)
      .innerJoin(ruleSources, eq(ruleSources.sourceId, ruleVersionSources.sourceId))
      .where(and(eq(ruleVersionSources.ruleId, step.sourceRuleKey!), eq(sql`${ruleVersionSources.version}::text`, step.sourceRuleVersion!), lt(ruleSources.nextDueAt, now)));
    warnings = notificationWarningState({ ruleId: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion, packs: loaded.packs,
      facts: toRulesFacts(ctx.plan.facts, home, { facts: declarations }), now,
      overduePins: new Set(overdue.length ? [`${step.sourceRuleKey}@${step.sourceRuleVersion}`] : []) }).warnings;
    const rule = loaded.packs.flatMap(pack => pack.rules).findLast(rule => rule.ruleId === step.sourceRuleKey && String(rule.version) === step.sourceRuleVersion);
    status = rule?.status ?? null; verifiedAt = rule?.lastVerifiedAt ?? null; askRole = rule?.askRole ?? askRole;
  }
  return { title: step.title, dueOn: date?.kind === "manual" || date?.kind === "confirmed" ? date.on : null, warnings,
    source: { kind: step.sourceKind as DigestStepDetail["source"]["kind"], available: safe.sourceAvailable,
      url: safe.sourceAvailable ? step.sourceUrl : null, quote: safe.sourceAvailable ? safe.sourceQuote : null,
      locator: safe.sourceAvailable ? safe.sourceLocator : null, documentTitle,
      pin: step.sourceRuleKey && step.sourceRuleVersion ? { ruleId: step.sourceRuleKey, version: step.sourceRuleVersion } : null,
      status, verifiedAt, asOf: typeof origin?.fields.asOf === "string" ? origin.fields.asOf : null, askRole } };
}

/** Feed counts are computed only after the complete authorized scan and fresh
 * resource projections. Neither reading nor aggregating consumes digest keys. */
export async function getDigestView(actor: string, searchId: string, options: { now?: Date; continueScan?: () => boolean } = {}): Promise<DigestView | null> {
  if (!actor || !uuidPattern.test(searchId)) return null;
  const now = options.now ?? new Date(), reminder = await getReminderView(actor, searchId, { now });
  if (!reminder) return null;
  const metadata = await getDb().transaction(async tx => {
    const access = await notificationAccess(tx, actor, searchId);
    if (!access) return null;
    const [pref] = await tx.select().from(notificationPreferences).where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actor)));
    const [runtime] = await tx.select().from(notificationRuntime).where(eq(notificationRuntime.id, 1));
    return { access, runtime, digest: !reminder.stopAll && pref?.digest === true && accessEpochKey(pref.accessEpoch) === accessEpochKey(access.epoch) };
  });
  if (!metadata) return null;
  const result: DigestView = { reminder, digest: metadata.digest, service: digestDeliveryHealth(reminder.service, metadata.runtime),
    coverage: (metadata.runtime?.captureGeneration ?? 0) > 1 ? "gap" : "not_on_file", asOf: now.toISOString(), feed: { status: "unavailable", windows: [] } };
  const began = performance.now(), continuing = () => performance.now() - began < 5000 && (options.continueScan?.() ?? true);
  try {
    // Access tracking commits before the stable read snapshot. Concurrent capture
    // observations cannot turn this feed into a repeatable-read baseline writer.
    await reconcileDigestAccess(actor, searchId, { continueScan: continuing });
    result.feed = await getDb().transaction(async tx => {
      const range = digestWindow(now), events: DigestSourceRef[] = [];
      let cursor: DigestSourceCursor | null = null, coverageFrom = range.retentionFrom;
      while (true) {
        checkDigestScan(continuing);
        const page = await readDigestCandidates(tx, { actorId: actor, searchId, from: range.retentionFrom,
          to: now.toISOString(), now, mode: "feed", readOnlyBaseline: true, cursor, limit: 100, continueScan: continuing });
        if (!page.available) return { status: "unavailable" as const, windows: [] };
        events.push(...page.events); coverageFrom = latestTimestamp(coverageFrom, page.coverageFrom);
        if (page.complete) break;
        if (!page.cursor) throw new Error("digest_cursor_missing");
        cursor = page.cursor;
      }
      const details = new Map<string, DigestStepDetail | null>(), evidenceCache: EvidenceCache = new Map();
      for (const id of new Set(events.flatMap(event => !reminder.household && event.stepId ? [event.stepId] : []))) {
        checkDigestScan(continuing);
        details.set(id, await readDigestStepDetail(tx, actor, searchId, id, now, evidenceCache));
      }
      const visible = events.filter(event => !event.stepId || reminder.household || details.get(event.stepId) !== null);
      const windows: DigestFeedWindow[] = [];
      const boundary = Date.parse(range.end), week = 7 * 86400000;
      for (let index = 0; index < 5; index++) {
        const start = new Date(boundary - index * week).toISOString(), end = index === 0 ? now.toISOString() : new Date(boundary - (index - 1) * week).toISOString();
        const rows = visible.filter(event => timestampKey(event.occurredAt) >= timestampKey(start) && timestampKey(event.occurredAt) < timestampKey(end));
        // Internal vote-pair and event identities never become React keys or props.
        const groups = new Map<string, DigestSourceRef[]>();
        for (const row of rows) {
          const key = `${row.category}:${row.stepId ?? row.homeId ?? ""}`;
          const group = groups.get(key) ?? []; group.push(row); groups.set(key, group);
        }
        const entries = [...groups.values()].map(group => {
          const last = group.at(-1)!;
          const href = last.homeId && metadata.access.epoch.membershipId ? `/s/${searchId}/homes/${last.homeId}`
            : last.stepId && reminder.household ? `/s/${searchId}/plan/steps/${last.stepId}` : null;
          return { category: last.category, count: countDigestEvents(group)[last.category], occurredAt: last.occurredAt, href,
            detail: last.stepId ? details.get(last.stepId) ?? null : null };
        }).reverse();
        windows.push({ start, end, current: index === 0, partial: timestampKey(coverageFrom) > timestampKey(start), counts: countDigestEvents(rows), entries });
      }
      checkDigestScan(continuing);
      return { status: "ready" as const, windows };
    }, { isolationLevel: "repeatable read" });
  } catch {
    result.feed = { status: "error", windows: [] };
  }
  return result;
}

/** Only a scope selector: no names, update counts or cross-search feed. Candidate
 * references come from this viewer's own rows and CORE reauthorizes every one. */
export async function readNotificationScopes(actor: string): Promise<{ searchId: string; label: string }[]> {
  if (!actor) return [];
  return getDb().transaction(async tx => {
    const { rows } = await tx.execute<{ searchId: string }>(sql`
      select distinct candidate.search_id as "searchId" from (
        select m.search_id from public.memberships m where m.user_id=${actor} and m.removed_at is null
        union
        select p.search_id from public.participants own
          join public.deals d on d.id=own.deal_id join public.plans p on p.id=d.plan_id
          where own.user_id=${actor} and own.removed_at is null
      ) candidate join public.searches s on s.id=candidate.search_id and s.deletion_request_id is null
      order by candidate.search_id`);
    const scopes: { searchId: string; label: string }[] = [];
    for (const row of rows) {
      const access = await notificationAccess(tx, actor, row.searchId);
      if (access) scopes.push({ searchId: row.searchId, label: digestCopy.scopeLabel(access.epoch.membershipId === null, scopes.length + 1) });
    }
    return scopes;
  });
}
