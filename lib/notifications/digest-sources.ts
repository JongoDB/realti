import "server-only";
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { comments, homes, notificationPreferences, notificationRuntime, notificationUsers, planEvents, plans, planStepOrigins, searchChanges, steps, type NotificationDigestCounts } from "../db/schema";
import { currentInviteEpoch, currentMember, effectiveAssignment, planContext, stepVisible, type Context, type Step } from "../deals/context";
import { lockSearchFence } from "../data-rights/guards";
import { readPlanHome } from "../plans/context-home";
import { stepReadOnlyReason } from "../plans/lifecycle";
import type { DomainTx } from "../plans/commands";
import { captureBarrier, type WarningKind } from "./capture";
import { digestAccessBaselineSchema, reconcileDigestAccessInTransaction, type DigestAccessBaselineV1 } from "./digest-access";
import { accessEpochKey } from "./preferences";
import { checkDigestScan, digestWindow, latestTimestamp, timestampKey, type DbTimestamp } from "./digest-window";

export type DigestSource = "plan_events" | "search_changes";
export type DigestSourceKey = { source: DigestSource; eventId: string };
export type DigestSourceCursor = DigestSourceKey & { occurredAt: DbTimestamp };
export type DigestSourceRef = DigestSourceCursor & {
  category: keyof NotificationDigestCounts; groupKey: string; homeId: string | null; stepId: string | null; commentId: string | null;
  warningKind: WarningKind | null; facet: "material" | "assignment" | "status" | "completion" | null; scopeKey: string;
};
export type DigestCandidateInput = {
  actorId: string; searchId: string; from: DbTimestamp; to: DbTimestamp; mode: "mail" | "feed" | "selected";
  now?: Date; cursor?: DigestSourceCursor | null; limit?: number; continueScan?: () => boolean; keys?: readonly DigestSourceKey[];
  readOnlyBaseline?: boolean;
};
export type DigestCandidatePage = { events: DigestSourceRef[]; cursor: DigestSourceCursor | null; complete: boolean;
  available: boolean; reportingFrom: DbTimestamp; coverageFrom: DbTimestamp; partial: boolean };
type RawEvent = DigestSourceCursor & { kind: string; homeId: string | null; stepId: string | null; commentId: string | null;
  voteSubjectKey: string | null; warningKind: string | null; fields: unknown };
const pageLimit = 100;
const precise = (value: SQL) => sql<string>`to_char(${value} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const key = (event: DigestSourceKey) => `${event.source}:${event.eventId}`;
const renderMode = () => Object.assign(new Set<string>(), { render: true });
const warningKinds = new Set(["needs_recheck", "rule_updated", "retired", "source_check_overdue"]);
const materialFields = new Set(["title", "reason", "domain", "ownerRole", "assignedUserId", "sourceKind", "sourceUrl", "sourceQuote", "sourceDocumentId", "sourceLocator", "sourceRuleKey", "sourceRuleVersion"]);
const planKinds = ["step.edited", "step.assignment_changed", "step.started", "step.reset", "step.completed", "step.reopened", "step.date_confirmed", "step.date_changed"] as const;

function classify(event: RawEvent): Omit<DigestSourceRef, keyof DigestSourceCursor | "scopeKey"> | null {
  const base = { homeId: event.homeId, stepId: event.stepId, commentId: event.commentId, warningKind: null, facet: null };
  if (["home.added", "home.updated"].includes(event.kind) && event.homeId) return { ...base, category: "homes", groupKey: event.homeId };
  if (event.kind === "vote.changed" && event.homeId && event.voteSubjectKey) return { ...base, category: "votes", groupKey: `${event.homeId}:${event.voteSubjectKey}` };
  if (event.kind === "comment.added" && event.homeId && event.commentId) return { ...base, category: "comments", groupKey: event.commentId };
  if (!event.stepId) return null;
  if (["warning.added", "warning.removed"].includes(event.kind) && event.warningKind && warningKinds.has(event.warningKind))
    return { ...base, category: "warnings", warningKind: event.warningKind as WarningKind, groupKey: `${event.stepId}:${event.warningKind}` };
  if (["step.date_confirmed", "step.date_changed"].includes(event.kind)) return { ...base, category: "dates", groupKey: event.stepId };
  const facet = event.kind === "step.completed" ? "completion" : event.kind === "step.assignment_changed" ? "assignment"
    : ["step.started", "step.reset", "step.reopened"].includes(event.kind) ? "status"
      : event.kind === "step.created" || (event.kind === "step.edited" && Array.isArray(event.fields) && event.fields.some(field => typeof field === "string" && materialFields.has(field))) ? "material" : null;
  return facet ? { ...base, category: "steps", groupKey: `${event.stepId}:${facet === "completion" ? "completion" : "changes"}`, facet } : null;
}
function after(at: SQL, id: SQL, source: DigestSource, cursor?: DigestSourceCursor | null) {
  if (!cursor) return undefined;
  return sql`(${at},${source === "plan_events" ? 0 : 1}::integer,${id})>
    (${cursor.occurredAt}::timestamptz,${cursor.source === "plan_events" ? 0 : 1}::integer,${cursor.eventId}::uuid)`;
}
function unreported(source: DigestSource, id: SQL, input: DigestCandidateInput) {
  if (input.mode !== "mail") return undefined;
  return sql`not exists(select 1 from notification_digest_items d where d.search_id=${input.searchId}::uuid
    and d.user_id=${input.actorId} and d.source=${source} and d.event_id=${id})`;
}
async function rawPage(tx: DomainTx, input: DigestCandidateInput, generation: number, from: DbTimestamp, cursor: DigestSourceCursor | null, limit: number) {
  const ids = (source: DigestSource) => input.keys?.filter(key => key.source === source).map(key => key.eventId);
  const journalIds = ids("search_changes"), planIds = ids("plan_events");
  const journal = journalIds && !journalIds.length ? [] : await tx.select({ source: sql<"search_changes">`'search_changes'`, eventId: searchChanges.id,
    occurredAt: precise(sql`${searchChanges.occurredAt}`), kind: searchChanges.kind, homeId: searchChanges.homeId, stepId: searchChanges.stepId,
    commentId: searchChanges.commentId, voteSubjectKey: searchChanges.voteSubjectKey, warningKind: searchChanges.warningKind, fields: sql<unknown>`null` })
    .from(searchChanges).where(and(eq(searchChanges.searchId, input.searchId), eq(searchChanges.captureGeneration, generation),
      sql`${searchChanges.occurredAt}>=${from}::timestamptz and ${searchChanges.occurredAt}<${input.to}::timestamptz`,
      after(sql`${searchChanges.occurredAt}`, sql`${searchChanges.id}`, "search_changes", cursor),
      journalIds ? inArray(searchChanges.id, journalIds) : undefined, unreported("search_changes", sql`${searchChanges.id}`, input)))
    .orderBy(searchChanges.occurredAt, searchChanges.id).limit(limit + 1);
  checkDigestScan(input.continueScan);
  const events = planIds && !planIds.length ? [] : await tx.select({ source: sql<"plan_events">`'plan_events'`, eventId: planEvents.id,
    occurredAt: precise(sql`${planEvents.createdAt}`), kind: planEvents.event, homeId: sql<string | null>`null`, stepId: planEvents.stepId,
    commentId: sql<string | null>`null`, voteSubjectKey: sql<string | null>`null`, warningKind: sql<string | null>`null`, fields: sql<unknown>`${planEvents.payload}->'fields'` })
    .from(planEvents).innerJoin(plans, eq(plans.id, planEvents.planId)).where(and(eq(plans.searchId, input.searchId), inArray(planEvents.event, planKinds),
      sql`${planEvents.createdAt}>=${from}::timestamptz and ${planEvents.createdAt}<${input.to}::timestamptz`,
      after(sql`${planEvents.createdAt}`, sql`${planEvents.id}`, "plan_events", cursor),
      planIds ? inArray(planEvents.id, planIds) : undefined, unreported("plan_events", sql`${planEvents.id}`, input)))
    .orderBy(planEvents.createdAt, planEvents.id).limit(limit + 1);
  return [...journal, ...events].sort((a, b) => timestampKey(a.occurredAt).localeCompare(timestampKey(b.occurredAt))
    || a.source.localeCompare(b.source) || a.eventId.localeCompare(b.eventId)).slice(0, limit + 1);
}
type Grant = { from: DbTimestamp; proof: unknown };
const memberProof = (m: NonNullable<DigestAccessBaselineV1["membership"]>) => [m.membershipId, m.inviteEpoch, m.role, m.continuousFrom];
const participantProof = (p: DigestAccessBaselineV1["participants"][number]) => [p.participantId, p.dealId, p.role, p.membershipId, p.inviteEpoch, p.continuousFrom];
const assignmentProof = (a: DigestAccessBaselineV1["assignments"][number]) => [a.stepId, a.participantId, a.role, a.sourceEventId, a.continuousFrom];
function stepGrant(ctx: Context, step: Step, baseline: DigestAccessBaselineV1, currentAssignmentEvent: string | null): Grant | null {
  const member = baseline.membership;
  if (ctx.role === "buyer" || ctx.role === "partner") return member && member.membershipId === ctx.member?.id ? { from: member.continuousFrom, proof: memberProof(member) } : null;
  if (ctx.role === "agent" && !ctx.deal) return member && member.membershipId === ctx.member?.id ? { from: member.continuousFrom, proof: memberProof(member) } : null;
  const participant = baseline.participants.find(p => p.participantId === ctx.participant?.id && p.dealId === ctx.deal?.id && p.role === ctx.role
    && p.membershipId === ctx.participant.legacyMembershipId && p.inviteEpoch === ctx.participant.legacyInviteEpoch);
  if (!participant) return null;
  const from = ctx.role === "agent" && member ? latestTimestamp(member.continuousFrom, participant.continuousFrom) : participant.continuousFrom;
  if (ctx.role === "agent") return member ? { from, proof: [memberProof(member), participantProof(participant)] } : null;
  if (ctx.role === "lender" && step.domain === "financing") return { from, proof: participantProof(participant) };
  const assignment = baseline.assignments.find(a => a.stepId === step.id && a.participantId === participant.participantId && a.role === step.ownerRole && a.sourceEventId === currentAssignmentEvent);
  return assignment ? { from: latestTimestamp(from, assignment.continuousFrom), proof: [participantProof(participant), assignmentProof(assignment)] } : null;
}

/** Server-only shared source projection. It returns no source content or actor identity. */
export async function readDigestCandidates(tx: DomainTx, input: DigestCandidateInput): Promise<DigestCandidatePage> {
  const limit = input.limit ?? pageLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > pageLimit || (input.keys && input.keys.length > pageLimit)) throw new Error("digest_page_limit");
  checkDigestScan(input.continueScan);
  await tx.execute(sql`set local lock_timeout='2s'`); await tx.execute(sql`set local statement_timeout='5s'`);
  let capture = await captureBarrier(tx);
  const activeCapture = capture !== null;
  let partial = false;
  let coverageFrom = input.from;
  const empty = (available: boolean, reportingFrom = input.from): DigestCandidatePage => ({ available, events: [], cursor: null, complete: true, reportingFrom, coverageFrom, partial });
  if (!await lockSearchFence(tx, input.actorId, input.searchId)) return empty(false);
  let baseline: DigestAccessBaselineV1 | null;
  if (capture && !input.readOnlyBaseline) {
    baseline = await reconcileDigestAccessInTransaction(tx, input.actorId, input.searchId, { continueScan: input.continueScan });
  } else {
    if (!capture && input.mode !== "feed") return empty(false);
    const [runtime] = await tx.select({ generation: notificationRuntime.captureGeneration, startedAt: precise(sql`${notificationRuntime.captureStartedAt}`) })
      .from(notificationRuntime).where(eq(notificationRuntime.id, 1));
    const [pref] = await tx.select({ baseline: notificationPreferences.digestAccessBaseline }).from(notificationPreferences)
      .where(and(eq(notificationPreferences.searchId, input.searchId), eq(notificationPreferences.userId, input.actorId)));
    const decoded = digestAccessBaselineSchema.safeParse(pref?.baseline);
    if (!runtime?.generation || !runtime.startedAt || !decoded.success || decoded.data.captureGeneration !== runtime.generation
      || (capture && capture.generation !== runtime.generation)) return empty(false);
    capture = { generation: runtime.generation, startedAt: runtime.startedAt };
    baseline = decoded.data;
    // Retained reads never infer a grant or write a replacement baseline.
  }
  if (!baseline || baseline.captureGeneration !== capture.generation) return empty(false);
  const member = await currentMember(tx, input.searchId, input.actorId);
  const epoch = await currentInviteEpoch(tx, input.searchId, input.actorId);
  const membership = member && baseline.membership?.membershipId === member.id && baseline.membership.role === member.role && baseline.membership.inviteEpoch === epoch ? baseline.membership : null;
  baseline = { ...baseline, membership };
  const contexts = new Map<string | null, Context | null>();
  const validParticipants: DigestAccessBaselineV1["participants"] = [];
  for (const participant of baseline.participants) {
    checkDigestScan(input.continueScan);
    if (!contexts.has(participant.dealId)) {
      const ctx = await planContext(tx, input.actorId, input.searchId, participant.dealId, renderMode(), true);
      contexts.set(participant.dealId, ctx.ok ? ctx : null);
    }
    const current = contexts.get(participant.dealId)?.participant;
    if (current?.id === participant.participantId && current.role === participant.role
      && current.legacyMembershipId === participant.membershipId && current.legacyInviteEpoch === participant.inviteEpoch) validParticipants.push(participant);
  }
  baseline = { ...baseline, participants: validParticipants };
  if (!membership && !baseline.participants.length) return empty(false);
  let baseFrom = capture.startedAt;
  if (input.mode !== "feed") {
    const [pref] = await tx.select({ row: notificationPreferences,
      enabledAt: precise(sql`${notificationPreferences.digestEnabledAt}`) }).from(notificationPreferences)
      .where(and(eq(notificationPreferences.searchId, input.searchId), eq(notificationPreferences.userId, input.actorId)));
    const [global] = await tx.select({ stopAll: notificationUsers.stopAll }).from(notificationUsers).where(eq(notificationUsers.userId, input.actorId));
    if (!pref?.row.digest || !pref.enabledAt || pref.row.digestCopyVersion === null || global?.stopAll
      || accessEpochKey(pref.row.accessEpoch) !== JSON.stringify([member?.id ?? null, epoch])) return empty(false);
    baseFrom = latestTimestamp(baseFrom, pref.enabledAt);
  }
  const from = latestTimestamp(input.from, baseFrom);
  const currentWeekStart = timestampKey(digestWindow(input.now ?? new Date()).start);
  // Completeness metadata only. Each event keeps its own applicable scope floor;
  // a later unrelated grant must never hide older authorized changes.
  coverageFrom = latestTimestamp(baseFrom, ...(membership ? [membership.continuousFrom] : []), ...baseline.participants.map(p => p.continuousFrom),
    ...baseline.assignments.filter(a => baseline!.participants.some(p => p.participantId === a.participantId)).map(a => a.continuousFrom));
  partial = timestampKey(coverageFrom) > currentWeekStart;
  if (input.mode === "selected" && !input.keys?.length) return empty(true, baseFrom);
  let cursor = input.cursor ?? null;
  const planHomes = new Map<string, Awaited<ReturnType<typeof readPlanHome>>>();
  while (true) {
    checkDigestScan(input.continueScan);
    const raw = await rawPage(tx, input, capture.generation, from, cursor, limit);
    const page = raw.slice(0, limit);
    if (!page.length) return empty(true, baseFrom);
    const homeIds = [...new Set(page.flatMap(event => event.homeId ? [event.homeId] : []))];
    const existingHomes = homeIds.length ? await tx.select({ id: homes.id }).from(homes).where(and(eq(homes.searchId, input.searchId), inArray(homes.id, homeIds))) : [];
    const homeSet = new Set(existingHomes.map(home => home.id));
    const commentIds = [...new Set(page.flatMap(event => event.commentId ? [event.commentId] : []))];
    const currentComments = commentIds.length ? await tx.select({ id: comments.id, homeId: comments.homeId }).from(comments)
      .innerJoin(homes, eq(homes.id, comments.homeId)).where(and(eq(homes.searchId, input.searchId), isNull(comments.deletedAt), inArray(comments.id, commentIds))) : [];
    const commentById = new Map(currentComments.map(comment => [comment.id, comment]));
    const stepIds = [...new Set(page.flatMap(event => event.stepId ? [event.stepId] : []))];
    const currentSteps = stepIds.length ? await tx.select({ step: steps }).from(steps).innerJoin(plans, eq(plans.id, steps.planId))
      .where(and(eq(plans.searchId, input.searchId), inArray(steps.id, stepIds))) : [];
    const stepById = new Map(currentSteps.map(({ step }) => [step.id, step]));
    const origins = stepIds.length ? await tx.select().from(planStepOrigins).where(inArray(planStepOrigins.stepId, stepIds)) : [];
    const originById = new Map(origins.map(origin => [origin.stepId, origin]));
    const assignmentEvents = stepIds.length ? await tx.execute<{ step_id: string; id: string }>(sql`select distinct on(e.step_id) e.step_id,e.id
      from plan_events e join steps s on s.id=e.step_id where e.step_id in (${sql.join(stepIds.map(id => sql`${id}::uuid`), sql`,`)})
      and e.event='step.assignment_changed' and e.payload->'newAssignment'->>'userId'=${input.actorId}
      and e.payload->'newAssignment'->>'role'=s.owner_role order by e.step_id,e.created_at desc,e.id desc`) : { rows: [] };
    const assignmentByStep = new Map(assignmentEvents.rows.map(row => [row.step_id, row.id]));
    const eligible: { event: DigestSourceRef; floor: DbTimestamp }[] = [];
    for (const rawEvent of page) {
      checkDigestScan(input.continueScan);
      const classified = classify(rawEvent); if (!classified) continue;
      let grant: Grant | null = null;
      if (classified.stepId) {
        const step = stepById.get(classified.stepId); if (!step) continue;
        if (!contexts.has(step.dealId)) {
          const ctx = await planContext(tx, input.actorId, input.searchId, step.dealId, renderMode(), true);
          contexts.set(step.dealId, ctx.ok ? ctx : null);
        }
        const ctx = contexts.get(step.dealId);
        if (!ctx || ctx.deal?.status === "terminated" || !await stepVisible(tx, ctx, step)) continue;
        if (!planHomes.has(ctx.plan.id)) planHomes.set(ctx.plan.id, await readPlanHome(tx, ctx));
        if (await stepReadOnlyReason(tx, ctx, step, { planId: ctx.plan.id, stepId: step.id, origin: originById.get(step.id) ?? null, home: planHomes.get(ctx.plan.id) ?? null })) continue;
        const needsPersonalAssignment = !["buyer", "partner", "agent"].includes(ctx.role) && !(ctx.role === "lender" && step.domain === "financing");
        if (needsPersonalAssignment && await effectiveAssignment(tx, ctx, step) !== input.actorId) continue;
        grant = stepGrant(ctx, step, baseline, assignmentByStep.get(step.id) ?? null);
        if (!grant && (!activeCapture || input.readOnlyBaseline) && needsPersonalAssignment) return empty(false, baseFrom);
      } else {
        if (!membership || !classified.homeId || !homeSet.has(classified.homeId)) continue;
        if (classified.commentId && commentById.get(classified.commentId)?.homeId !== classified.homeId) continue;
        grant = { from: membership.continuousFrom, proof: memberProof(membership) };
      }
      if (!grant) continue;
      const scopeKey = createHash("sha256").update(JSON.stringify([capture.generation, baseFrom, grant.proof])).digest("hex");
      eligible.push({ event: { source: rawEvent.source, eventId: rawEvent.eventId, occurredAt: rawEvent.occurredAt, ...classified, scopeKey }, floor: latestTimestamp(baseFrom, grant.from) });
    }
    // Scope comparisons remain in PostgreSQL, including sub-millisecond grants.
    const allowed = eligible.length ? await tx.execute<{ key: string }>(sql`select v.key from (values
      ${sql.join(eligible.map(({ event, floor }) => sql`(${key(event)}::text,${event.occurredAt}::timestamptz,${floor}::timestamptz)`), sql`,`)})
      as v(key,occurred_at,scope_from) where v.occurred_at>=v.scope_from`) : { rows: [] };
    const allowedSet = new Set(allowed.rows.map(row => row.key));
    const visible = eligible.filter(({ event }) => allowedSet.has(key(event)));
    if (visible.length) {
      const last = visible.at(-1)!.event;
      return { available: true, events: visible.map(row => row.event), cursor: { source: last.source, eventId: last.eventId, occurredAt: last.occurredAt },
        complete: raw.length <= limit, reportingFrom: baseFrom, coverageFrom, partial };
    }
    if (raw.length <= limit) return empty(true, baseFrom);
    const last = page.at(-1)!;
    cursor = { source: last.source, eventId: last.eventId, occurredAt: last.occurredAt };
  }
}
