import "server-only";
import { z } from "zod";
import { professionalRoles, storedSearchRoles } from "../roles";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { memberships, notificationPreferences, participants, planEvents, plans, steps } from "../db/schema";
import { effectiveAssignment, planContext, stepVisible, uuidPattern } from "../deals/context";
import { lockSearchFence } from "../data-rights/guards";
import { lockNotificationUser, notificationAccess } from "./preferences";
import { captureBarrier } from "./capture";
import type { DomainTx } from "../plans/commands";

// Keep the SQL timestamp string, including microseconds. Access cutoffs are
// compared in PostgreSQL rather than rounded through JavaScript Date.
const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 19) === value.slice(0, 19), "Invalid timestamp");
const uuid = z.uuid();
const basis = z.enum(["recorded", "observed"]);
const participant = z.strictObject({ participantId: uuid, dealId: uuid, role: z.enum(professionalRoles),
  membershipId: uuid.nullable(), inviteEpoch: uuid.nullable(), grantedAt: timestamp, continuousFrom: timestamp, basis });
const assignment = z.strictObject({ stepId: uuid, participantId: uuid.nullable(),
  role: z.enum(["buyer", "partner", ...professionalRoles]), sourceEventId: uuid.nullable(),
  continuousFrom: timestamp, observedAt: timestamp, basis });
export const digestAccessBaselineSchema = z.strictObject({
  version: z.literal(1), captureGeneration: z.number().int().positive(), observedAt: timestamp,
  membership: z.strictObject({ membershipId: uuid, inviteEpoch: uuid.nullable(), role: z.enum(storedSearchRoles),
    grantedAt: timestamp, continuousFrom: timestamp, basis }).nullable(),
  participants: z.array(participant).max(500), assignments: z.array(assignment).max(2000),
}).superRefine((value, ctx) => {
  if (new Set(value.participants.map(p => p.participantId)).size !== value.participants.length)
    ctx.addIssue({ code: "custom", message: "Duplicate participant identity", path: ["participants"] });
  if (new Set(value.assignments.map(a => a.stepId)).size !== value.assignments.length)
    ctx.addIssue({ code: "custom", message: "Duplicate assignment identity", path: ["assignments"] });
});
export type DigestAccessBaselineV1 = z.infer<typeof digestAccessBaselineSchema>;

const renderMode = () => Object.assign(new Set<string>(), { render: true });
const precise = (expression: ReturnType<typeof sql>) => sql<string>`to_char(${expression} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
function latest(...values: string[]) {
  const key = (value: string) => value.replace(/(?:\.(\d+))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? "").padEnd(6, "0")}Z`);
  return values.reduce((a, b) => key(a) >= key(b) ? a : b);
}

/** Own-user tracking only; it neither grants access nor changes consent/revision. */
export class DigestAccessInterrupted extends Error {
  constructor() { super("digest_access_interrupted"); }
}
export async function reconcileDigestAccess(actor: string | null, searchId: string, options: { continueScan?: () => boolean } = {}): Promise<DigestAccessBaselineV1 | null> {
  if (!actor || !uuidPattern.test(searchId)) return null;
  return getDb().transaction(tx => reconcileDigestAccessInTransaction(tx, actor, searchId, options));
}

/** Queue and feed callers own the transaction; tracking commits only with it. */
export async function reconcileDigestAccessInTransaction(tx: DomainTx, actor: string | null, searchId: string, options: { continueScan?: () => boolean } = {}): Promise<DigestAccessBaselineV1 | null> {
  if (!actor || !uuidPattern.test(searchId)) return null;
  const check = () => { if (options.continueScan && !options.continueScan()) throw new DigestAccessInterrupted(); };
  check();
    await tx.execute(sql`set local lock_timeout='2s'`);
    await tx.execute(sql`set local statement_timeout='5s'`);
    const capture = await captureBarrier(tx);
    check();
    if (!capture || !await lockSearchFence(tx, actor, searchId)) return null;
    const { rows: moments } = await tx.execute<{ observed_at: string }>(sql`select ${precise(sql`clock_timestamp()`)} as observed_at`);
    const observedAt = moments[0].observed_at;
    const empty: DigestAccessBaselineV1 = { version: 1, captureGeneration: capture.generation, observedAt, membership: null, participants: [], assignments: [] };
    const unavailable = async () => {
      // A content-free observed denial advances bounded scans, never access.
      await tx.update(notificationPreferences).set({ digestAccessBaseline: empty })
        .where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actor)));
      return null;
    };
    const access = await notificationAccess(tx, actor, searchId, check);
    if (!access) {
      return unavailable();
    }
    await lockNotificationUser(tx, actor);
    const [plan] = await tx.select().from(plans).where(eq(plans.searchId, searchId)).for("share");
    const current = await notificationAccess(tx, actor, searchId, check);
    if (!current) {
      return unavailable();
    }
    const [pref] = await tx.select().from(notificationPreferences)
      .where(and(eq(notificationPreferences.searchId, searchId), eq(notificationPreferences.userId, actor))).for("update");
    const decoded = pref?.digestAccessBaseline ? digestAccessBaselineSchema.safeParse(pref.digestAccessBaseline) : null;
    if (decoded && !decoded.success) return unavailable();
    const old = decoded?.success && decoded.data.captureGeneration === capture.generation ? decoded.data : null;
    const baseline: DigestAccessBaselineV1 = { version: 1, captureGeneration: capture.generation, observedAt, membership: null, participants: [], assignments: [] };
    if (current.epoch.membershipId) {
      const [member] = await tx.select({ id: memberships.id, role: memberships.role,
        grantedAt: precise(sql`${memberships.createdAt}`),
        invitedAt: sql<string | null>`(select to_char(i.accepted_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
          from invitations i where i.id=${current.epoch.inviteEpoch}::uuid)` })
        .from(memberships).where(eq(memberships.id, current.epoch.membershipId));
      if (!member) return null;
      const same = old?.membership?.membershipId === member.id && old.membership.inviteEpoch === current.epoch.inviteEpoch && old.membership.role === member.role;
      const roleChanged = old?.membership?.membershipId === member.id && old.membership.role !== member.role;
      baseline.membership = { membershipId: member.id, inviteEpoch: current.epoch.inviteEpoch,
        role: member.role as NonNullable<DigestAccessBaselineV1["membership"]>["role"],
        grantedAt: latest(member.grantedAt, ...(member.invitedAt ? [member.invitedAt] : [])),
        continuousFrom: same ? old!.membership!.continuousFrom : latest(capture.startedAt, member.grantedAt, ...(member.invitedAt ? [member.invitedAt] : []), ...(roleChanged || (old && !old.membership) ? [observedAt] : [])),
        basis: roleChanged ? "observed" : "recorded" };
    }
    const effectiveIds = current.epoch.participants.map(p => p.id);
    if (effectiveIds.length > 500) return unavailable();
    if (effectiveIds.length) {
      const rows = await tx.select({ id: participants.id, dealId: participants.dealId, role: participants.role,
        membershipId: participants.legacyMembershipId, inviteEpoch: participants.legacyInviteEpoch,
        grantedAt: precise(sql`${participants.createdAt}`) }).from(participants).where(inArray(participants.id, effectiveIds)).orderBy(participants.id);
      for (const p of rows) {
        check();
        const previous = old?.participants.find(value => value.participantId === p.id && value.dealId === p.dealId && value.role === p.role && value.membershipId === p.membershipId && value.inviteEpoch === p.inviteEpoch);
        baseline.participants.push({ participantId: p.id, dealId: p.dealId, role: p.role as DigestAccessBaselineV1["participants"][number]["role"],
          membershipId: p.membershipId, inviteEpoch: p.inviteEpoch, grantedAt: p.grantedAt,
          continuousFrom: previous?.continuousFrom ?? latest(capture.startedAt, p.grantedAt), basis: "recorded" });
      }
    }
    if (plan) {
      const contexts = new Map<string | null, Awaited<ReturnType<typeof planContext>>>();
      let after: string | undefined;
      assignmentPages: while (true) {
        check();
        const assigned = await tx.select().from(steps).where(and(eq(steps.planId, plan.id), eq(steps.assignedUserId, actor), after ? gt(steps.id, after) : undefined)).orderBy(steps.id).limit(250);
        for (const step of assigned) {
          check();
          if (!contexts.has(step.dealId)) contexts.set(step.dealId, await planContext(tx, actor, searchId, step.dealId, renderMode()));
          const ctx = contexts.get(step.dealId)!;
          if (!ctx.ok || !await stepVisible(tx, ctx, step) || await effectiveAssignment(tx, ctx, step) !== actor) continue;
          // Household/agent access and lender financing visibility do not require O.
          if (["buyer", "partner", "agent"].includes(ctx.role) || (ctx.role === "lender" && step.domain === "financing")) continue;
          const participantId = baseline.participants.find(p => p.dealId === step.dealId)?.participantId ?? null;
          const [event] = await tx.select({ id: planEvents.id, at: precise(sql`${planEvents.createdAt}`) }).from(planEvents)
            .where(and(eq(planEvents.stepId, step.id), eq(planEvents.event, "step.assignment_changed"),
              sql`${planEvents.payload}->'newAssignment'->>'userId'=${actor}`,
              sql`${planEvents.payload}->'newAssignment'->>'role'=${step.ownerRole}`))
            .orderBy(desc(planEvents.createdAt), desc(planEvents.id)).limit(1);
          const previous = old?.assignments.find(a => a.stepId === step.id && a.participantId === participantId && a.role === step.ownerRole && a.sourceEventId === (event?.id ?? null));
          const scopeFrom = baseline.participants.find(p => p.participantId === participantId)?.continuousFrom ?? baseline.membership?.continuousFrom ?? observedAt;
          baseline.assignments.push({ stepId: step.id, participantId, role: step.ownerRole as DigestAccessBaselineV1["assignments"][number]["role"],
            sourceEventId: event?.id ?? null, continuousFrom: previous?.continuousFrom ?? latest(capture.startedAt, scopeFrom, event?.at ?? observedAt),
            observedAt: previous?.observedAt ?? observedAt, basis: event ? "recorded" : "observed" });
          if (baseline.assignments.length > 2000) return unavailable();
        }
        if (assigned.length < 250) break assignmentPages;
        after = assigned.at(-1)!.id;
      }
    }
    const value = digestAccessBaselineSchema.parse(baseline);
    check();
    await tx.insert(notificationPreferences).values({ searchId, userId: actor, digestAccessBaseline: value })
      .onConflictDoUpdate({ target: [notificationPreferences.searchId, notificationPreferences.userId], set: { digestAccessBaseline: value } });
    return value;
}
