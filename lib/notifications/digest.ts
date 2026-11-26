import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { notificationDeliveries, notificationDigestItems as items, notificationOpportunities as opportunities, notificationPreferences, type NotificationDigestCounts } from "../db/schema";
import { databaseNow } from "../email/meter";
import type { DomainTx } from "../plans/commands";
import { captureBarrier } from "./capture";
import { configuredDigestFooter } from "./footer";
import { readDigestCandidates, type DigestSourceCursor, type DigestSourceKey, type DigestSourceRef } from "./digest-sources";
import { checkDigestScan, digestEventWindowEnd, digestWindow, latestTimestamp, timestampKey, type DbTimestamp, type DigestWindow } from "./digest-window";

export { DigestScanInterrupted } from "./digest-window";
export { releaseUnusedDigestItems, markDigestItemsAttempted, settleDigestItems } from "./digest-lifecycle";
export type { DigestSourceRef, DigestSourceKey } from "./digest-sources";
export type DigestDraft = Omit<typeof opportunities.$inferInsert, "id" | "searchId" | "userId" | "state" | "attemptedAt" | "envelopeId"> & { kind: "digest" };
type Identity = { preferenceId: string; preferenceRevision: number; searchId: string; userId: string };
export type DigestEvaluation = { fingerprint: string; digestCounts: NotificationDigestCounts; earlierCounts: NotificationDigestCounts; partial: boolean };
export type DigestReady = Identity & DigestEvaluation & { kind: "ready"; window: DigestWindow; opportunity: DigestDraft;
  events: DigestSourceRef[]; replacingEnvelopeId?: string };
export type DigestPrepared = DigestReady | (Identity & { kind: "empty"; window: DigestWindow; reportingFrom: DbTimestamp }) | { kind: "disabled" | "closed" };
export type PrepareDigestInput = { preferenceId: string; batchOn: string; now: Date | DbTimestamp; continueScan?: () => boolean;
  readOnlyBaseline?: boolean; persistEmpty?: boolean };
type Item = typeof items.$inferSelect;
const iso = (at: Date | DbTimestamp) => at instanceof Date ? at.toISOString() : at;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sourceKey = (event: DigestSourceKey) => `${event.source}:${event.eventId}`;
const zero = (): NotificationDigestCounts => ({ homes: 0, votes: 0, comments: 0, steps: 0, dates: 0, warnings: 0 });

/** Counts are per original weekly window and category, after authorization. */
export function countDigestEvents(events: readonly DigestSourceRef[]): NotificationDigestCounts {
  const result = zero(), seen = new Set<string>();
  for (const event of events) {
    const key = `${digestEventWindowEnd(event.occurredAt)}:${event.category}:${event.groupKey}`;
    if (!seen.has(key)) { seen.add(key); result[event.category]++; }
  }
  return result;
}
function evaluation(events: DigestSourceRef[], window: DigestWindow, reportingFrom: DbTimestamp, partial: boolean): DigestEvaluation {
  const ordered = [...events].sort((a, b) => sourceKey(a).localeCompare(sourceKey(b)));
  return { digestCounts: countDigestEvents(events), earlierCounts: countDigestEvents(events.filter(event => timestampKey(event.occurredAt) < timestampKey(window.start))),
    partial, fingerprint: hash([1, window, reportingFrom, partial, ordered]) };
}
async function selectedItems(tx: DomainTx, opportunityId: string, continueScan?: () => boolean) {
  const result: Item[] = []; let cursor: DigestSourceKey | undefined;
  while (true) {
    checkDigestScan(continueScan);
    const page = await tx.select().from(items).where(and(eq(items.opportunityId, opportunityId), cursor
      ? or(gt(items.source, cursor.source), and(eq(items.source, cursor.source), gt(items.eventId, cursor.eventId))) : undefined))
      .orderBy(items.source, items.eventId).limit(100);
    result.push(...page);
    if (page.length < 100) return result;
    const last = page.at(-1)!; cursor = { source: last.source as DigestSourceKey["source"], eventId: last.eventId };
  }
}
async function visibleSelected(tx: DomainTx, rows: readonly { source: string; eventId: string }[], identity: Identity, window: DigestWindow, now: Date, continueScan?: () => boolean,
  options: { allowSubset?: boolean; readOnlyBaseline?: boolean } = {}) {
  const events: DigestSourceRef[] = []; let reportingFrom = window.retentionFrom, coverageFrom = window.retentionFrom;
  for (let offset = 0; offset < rows.length; offset += 100) {
    const keys = rows.slice(offset, offset + 100).map(row => ({ source: row.source as DigestSourceKey["source"], eventId: row.eventId }));
    let cursor: DigestSourceCursor | null = null;
    while (true) {
      checkDigestScan(continueScan);
      const page = await readDigestCandidates(tx, { actorId: identity.userId, searchId: identity.searchId, from: window.retentionFrom,
        to: window.end, mode: "selected", now, keys, cursor, limit: 100, continueScan, readOnlyBaseline: options.readOnlyBaseline });
      if (!page.available) return null;
      events.push(...page.events); reportingFrom = page.reportingFrom; coverageFrom = latestTimestamp(coverageFrom, page.coverageFrom);
      if (page.complete) break;
      cursor = page.cursor;
    }
  }
  if ((!options.allowSubset && events.length !== rows.length) || new Set(events.map(sourceKey)).size !== events.length) return null;
  return { events, reportingFrom, coverageFrom };
}
function ready(identity: Identity, events: DigestSourceRef[], window: DigestWindow, reportingFrom: DbTimestamp, coverageFrom: DbTimestamp, replacingEnvelopeId?: string): DigestReady {
  const result = evaluation(events, window, reportingFrom, timestampKey(coverageFrom) > timestampKey(window.start));
  return { kind: "ready", ...identity, ...result, events, window, ...(replacingEnvelopeId ? { replacingEnvelopeId } : {}),
    opportunity: { kind: "digest", windowStart: new Date(window.start), windowEnd: new Date(window.end), reportingFrom: new Date(reportingFrom),
      expiresAt: new Date(window.expiresAt), fingerprint: result.fingerprint } };
}
function opportunityWindow(opportunity: typeof opportunities.$inferSelect): DigestWindow | null {
  return opportunity.windowStart && opportunity.windowEnd ? { start: opportunity.windowStart.toISOString(), end: opportunity.windowEnd.toISOString(),
    expiresAt: opportunity.expiresAt.toISOString(), retentionFrom: new Date(opportunity.windowEnd.getTime() - 28 * 86400000).toISOString() } : null;
}
async function retainVisibleKeys(tx: DomainTx, opportunityId: string, rows: Item[], events: readonly DigestSourceRef[], continueScan?: () => boolean) {
  const visible = new Set(events.map(sourceKey));
  const hidden = rows.filter(row => !visible.has(sourceKey(row as Item & DigestSourceKey)));
  for (let offset = 0; offset < hidden.length; offset += 100) {
    checkDigestScan(continueScan);
    await tx.delete(items).where(and(eq(items.opportunityId, opportunityId), isNull(items.attemptedAt),
      or(...hidden.slice(offset, offset + 100).map(row => and(eq(items.source, row.source), eq(items.eventId, row.eventId))))));
  }
}

/** Narrow revalidation after the expensive discovery transaction. New arrivals
 * cannot enter this fixed set and baseline tracking never writes on this path. */
export async function revalidatePreparedDigest(tx: DomainTx, prepared: DigestReady, at: Date | DbTimestamp, continueScan?: () => boolean): Promise<DigestReady | null> {
  const now = new Date(iso(at));
  if (new Date(prepared.window.expiresAt) <= now || !configuredDigestFooter()) return null;
  const visible = await visibleSelected(tx, prepared.events, prepared, prepared.window, now, continueScan, { allowSubset: true, readOnlyBaseline: true });
  return visible?.events.length ? ready(prepared, visible.events, prepared.window, visible.reportingFrom, visible.coverageFrom, prepared.replacingEnvelopeId) : null;
}

/** Only an unsigned, never-attempted selection may lose hidden keys and be
 * recounted. A budget freeze retains the strict whole-payload policy. */
export async function refreshUnattemptedDigest(tx: DomainTx, supplied: typeof opportunities.$inferSelect, at: Date | DbTimestamp, continueScan?: () => boolean): Promise<DigestEvaluation | null> {
  checkDigestScan(continueScan);
  if (supplied.kind !== "digest" || !supplied.envelopeId) return null;
  const [envelope] = await tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, supplied.envelopeId)).for("update");
  const [opportunity] = await tx.select().from(opportunities).where(eq(opportunities.id, supplied.id)).for("update");
  if (!envelope || !opportunity || opportunity.envelopeId !== envelope.id) return null;
  if (envelope.firstAttemptAt || envelope.signingIssuedAt) return evaluateDigest(tx, opportunity, at, continueScan);
  const now = new Date(iso(at)), window = opportunityWindow(opportunity);
  if (!window || opportunity.expiresAt <= now || !["pending", "selected"].includes(opportunity.state)) return null;
  const rows = await selectedItems(tx, opportunity.id, continueScan);
  if (rows.some(row => row.attemptedAt || row.outcome !== "selected")) return null;
  const [pref] = await tx.select({ id: notificationPreferences.id, revision: notificationPreferences.revision }).from(notificationPreferences)
    .where(and(eq(notificationPreferences.searchId, opportunity.searchId), eq(notificationPreferences.userId, opportunity.userId)));
  const visible = pref ? await visibleSelected(tx, rows, { preferenceId: pref.id, preferenceRevision: pref.revision, searchId: opportunity.searchId, userId: opportunity.userId }, window, now, continueScan,
    { allowSubset: true, readOnlyBaseline: true }) : null;
  await retainVisibleKeys(tx, opportunity.id, rows, visible?.events ?? [], continueScan);
  checkDigestScan(continueScan);
  if (!visible?.events.length) {
    await tx.update(opportunities).set({ state: "skipped", envelopeId: null }).where(eq(opportunities.id, opportunity.id));
    return null;
  }
  const result = evaluation(visible.events, window, visible.reportingFrom, timestampKey(visible.coverageFrom) > timestampKey(window.start));
  await tx.update(opportunities).set({ fingerprint: result.fingerprint, reportingFrom: new Date(visible.reportingFrom) }).where(eq(opportunities.id, opportunity.id));
  return result;
}

/** Finalize an empty evaluation under the caller's user/runtime fences. A stale
 * empty candidate can never replace a concurrently selected or attempted week. */
export async function closeEmptyDigestSelection(tx: DomainTx, prepared: Extract<DigestPrepared, { kind: "empty" }>): Promise<boolean> {
  const inserted = await tx.insert(opportunities).values({ searchId: prepared.searchId, userId: prepared.userId, kind: "digest",
    windowStart: new Date(prepared.window.start), windowEnd: new Date(prepared.window.end), reportingFrom: new Date(prepared.reportingFrom),
    expiresAt: new Date(prepared.window.expiresAt), state: "skipped", fingerprint: hash([prepared.window, prepared.reportingFrom, "empty"]) })
    .onConflictDoNothing().returning({ id: opportunities.id });
  return inserted.length === 1;
}

/** Queue-only: caller commits a ready selection only after attach in this TX. */
export async function prepareDigestSelection(tx: DomainTx, input: PrepareDigestInput): Promise<DigestPrepared> {
  checkDigestScan(input.continueScan);
  await tx.execute(sql`set local lock_timeout='2s'`); await tx.execute(sql`set local statement_timeout='5s'`);
  const capture = await captureBarrier(tx);
  if (!capture || !configuredDigestFooter()) return { kind: "disabled" };
  const [pref] = await tx.select().from(notificationPreferences).where(eq(notificationPreferences.id, input.preferenceId));
  if (!pref || !pref.digest) return { kind: "disabled" };
  const now = new Date(iso(input.now)), window = digestWindow(now);
  const identity = { preferenceId: pref.id, preferenceRevision: pref.revision, searchId: pref.searchId, userId: pref.userId };
  const [previous] = await tx.select().from(opportunities).where(and(eq(opportunities.searchId, pref.searchId), eq(opportunities.userId, pref.userId), eq(opportunities.windowEnd, new Date(window.end))));
  if (previous) {
    if (!["pending", "selected"].includes(previous.state) || previous.attemptedAt || previous.expiresAt <= now) return { kind: "closed" };
    const rows = await selectedItems(tx, previous.id, input.continueScan);
    if (rows.length) {
      const oldId = rows[0].envelopeId;
      const [old] = await tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, oldId));
      if (!old || old.firstAttemptAt || old.signingIssuedAt || !["pending", "skipped"].includes(old.state)
        || rows.some(row => row.attemptedAt || row.outcome !== "selected" || row.envelopeId !== oldId)) return { kind: "closed" };
      const selected = await visibleSelected(tx, rows, identity, window, now, input.continueScan, { allowSubset: true, readOnlyBaseline: input.readOnlyBaseline });
      if (!selected?.events.length) {
        if (!input.readOnlyBaseline) {
          await tx.delete(items).where(and(eq(items.opportunityId, previous.id), isNull(items.attemptedAt)));
          await tx.update(opportunities).set({ state: "skipped", envelopeId: null }).where(eq(opportunities.id, previous.id));
        }
        return { kind: "closed" };
      }
      const result = ready(identity, selected.events, window, selected.reportingFrom, selected.coverageFrom, old.batchOn !== input.batchOn ? old.id : undefined);
      if (!input.readOnlyBaseline) {
        await retainVisibleKeys(tx, previous.id, rows, selected.events, input.continueScan);
        await tx.update(opportunities).set({ fingerprint: result.fingerprint, reportingFrom: new Date(selected.reportingFrom) }).where(eq(opportunities.id, previous.id));
      }
      return result;
    }
  }
  const events: DigestSourceRef[] = []; let cursor: DigestSourceCursor | null = null, reportingFrom = capture.startedAt, coverageFrom = capture.startedAt;
  while (true) {
    checkDigestScan(input.continueScan);
    const page = await readDigestCandidates(tx, { actorId: pref.userId, searchId: pref.searchId, from: window.retentionFrom, to: window.end,
      mode: "mail", now, cursor, limit: 100, continueScan: input.continueScan, readOnlyBaseline: input.readOnlyBaseline });
    if (!page.available) return { kind: "disabled" };
    events.push(...page.events); reportingFrom = page.reportingFrom; coverageFrom = latestTimestamp(coverageFrom, page.coverageFrom);
    if (page.complete) break;
    cursor = page.cursor;
  }
  checkDigestScan(input.continueScan);
  if (!events.length) {
    const prepared = { kind: "empty" as const, ...identity, window, reportingFrom };
    if (input.persistEmpty !== false) await closeEmptyDigestSelection(tx, prepared);
    return prepared;
  }
  return ready(identity, events, window, reportingFrom, coverageFrom);
}

export async function attachDigestSelection(tx: DomainTx, input: { prepared: DigestReady; envelopeId: string; continueScan?: () => boolean }): Promise<DigestEvaluation & { opportunityId: string }> {
  checkDigestScan(input.continueScan);
  const { prepared, envelopeId } = input;
  const [envelope] = await tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, envelopeId)).for("update");
  if (!envelope || envelope.searchId !== prepared.searchId || envelope.userId !== prepared.userId || envelope.firstAttemptAt || envelope.signingIssuedAt) throw new Error("digest_envelope_mismatch");
  await tx.insert(opportunities).values({ ...prepared.opportunity, searchId: prepared.searchId, userId: prepared.userId, state: "selected", envelopeId }).onConflictDoNothing();
  const [opportunity] = await tx.select().from(opportunities).where(and(eq(opportunities.searchId, prepared.searchId), eq(opportunities.userId, prepared.userId), eq(opportunities.windowEnd, new Date(prepared.window.end)))).for("update");
  if (!opportunity || !["pending", "selected"].includes(opportunity.state) || opportunity.attemptedAt) throw new Error("digest_week_closed");
  const priorKeys = await selectedItems(tx, opportunity.id, input.continueScan);
  if (priorKeys.length) {
    const current = await refreshUnattemptedDigest(tx, opportunity, await databaseNow(tx), input.continueScan);
    if (!current || current.fingerprint !== prepared.fingerprint) throw new Error("digest_selection_conflict");
  }
  if (prepared.replacingEnvelopeId && prepared.replacingEnvelopeId !== envelopeId) {
    const [old] = await tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, prepared.replacingEnvelopeId)).for("update");
    if (!old || old.firstAttemptAt || old.signingIssuedAt || !["pending", "skipped"].includes(old.state)) throw new Error("digest_envelope_frozen");
    await tx.update(items).set({ envelopeId }).where(and(eq(items.opportunityId, opportunity.id), isNull(items.attemptedAt)));
    await tx.update(notificationDeliveries).set({ state: "skipped", reason: "ineligible", counts: null, fingerprint: null }).where(eq(notificationDeliveries.id, old.id));
  }
  for (let offset = 0; offset < prepared.events.length; offset += 100) {
    checkDigestScan(input.continueScan);
    const page = prepared.events.slice(offset, offset + 100);
    await tx.insert(items).values(page.map(event => ({ searchId: prepared.searchId, userId: prepared.userId, source: event.source, eventId: event.eventId,
      opportunityId: opportunity.id, envelopeId, occurredAt: sql`${event.occurredAt}::timestamptz` }))).onConflictDoNothing();
  }
  const held = await selectedItems(tx, opportunity.id, input.continueScan);
  const expected = new Set(prepared.events.map(sourceKey));
  if (held.length !== expected.size || held.some(row => row.envelopeId !== envelopeId || !expected.has(sourceKey(row as Item & DigestSourceKey)))) throw new Error("digest_selection_conflict");
  checkDigestScan(input.continueScan);
  await tx.update(opportunities).set({ ...prepared.opportunity, envelopeId, state: "selected" }).where(eq(opportunities.id, opportunity.id));
  return { opportunityId: opportunity.id, fingerprint: prepared.fingerprint, digestCounts: prepared.digestCounts, earlierCounts: prepared.earlierCounts, partial: prepared.partial };
}

/** Admission rechecks fixed selections; unseen/late events never join a retry. */
export async function evaluateDigest(tx: DomainTx, opportunity: typeof opportunities.$inferSelect, at: Date | DbTimestamp, continueScan?: () => boolean): Promise<DigestEvaluation | null> {
  if (opportunity.kind !== "digest" || !opportunity.windowStart || !opportunity.windowEnd || !opportunity.envelopeId || opportunity.expiresAt <= new Date(iso(at))) return null;
  const capture = await captureBarrier(tx); if (!capture) return null;
  const [pref] = await tx.select({ id: notificationPreferences.id, revision: notificationPreferences.revision }).from(notificationPreferences)
    .where(and(eq(notificationPreferences.searchId, opportunity.searchId), eq(notificationPreferences.userId, opportunity.userId)));
  if (!pref) return null;
  const rows = await selectedItems(tx, opportunity.id, continueScan); if (!rows.length) return null;
  const window = opportunityWindow(opportunity)!;
  const visible = await visibleSelected(tx, rows, { preferenceId: pref.id, preferenceRevision: pref.revision, searchId: opportunity.searchId, userId: opportunity.userId }, window, new Date(iso(at)), continueScan, { readOnlyBaseline: true });
  if (!visible) return null;
  return evaluation(visible.events, window, visible.reportingFrom, timestampKey(visible.coverageFrom) > timestampKey(window.start));
}
