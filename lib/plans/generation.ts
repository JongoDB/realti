import { searchAvailable } from "../data-rights/guards";
import "server-only";
import { captureBarrier, journalChange } from "../notifications/capture";
import { planCopy } from "../copy/plan";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { deals, homes, planEvents, plans, planStepOrigins, steps } from "../db/schema";
import { currentJurisdictions } from "../jurisdictions/model";
import { homesteadPreview } from "./templates";
import { requirePlanAccess } from "../authz";
import { getDb } from "../db/client";
import { denied, withHouseholdContext, type Context } from "../deals/context";
import { isHousehold } from "../roles";
import { logEvent } from "../log";
import type { DomainTx } from "./commands";
import { intakeSchema, readIntake, type PlanCommand } from "./model";
import { proposePlan } from "./proposals";
import { currentPlanHomeId } from "./context-home";
import { generationEvidence, privateUseForSearch, readGenerationInput } from "./evidence";
import { candidateIdentity, replacementGraph } from "./replacement-graph";
import { syncDateProposals, type DateProposalChange } from "./dates";
export { generationEvidence, privateUseForSearch, loadGenerationEvidence } from "./evidence";

// The first generated event is the durable build marker; Step deletion never
// turns a previously built Plan into an unbuilt one.
export async function hasBuiltPlan(tx: DomainTx, planId: string) {
  return (await tx.select({ id: planEvents.id }).from(planEvents).where(and(eq(planEvents.planId, planId), eq(planEvents.event, "plan.steps_generated"))).limit(1)).length > 0;
}

// Internal command primitive: caller holds CORE's Plan-first lock. This function
// writes only Steps/origins/events, never facts, and never runs from a render.
export async function syncPlan(tx: DomainTx, ctx: Context, event: { parentEventId?: string; mutationId?: string; createdAt?: Date; command?: PlanCommand } = {}): Promise<Parameters<typeof logEvent>[0] | undefined> {
  const input = await readGenerationInput(tx, ctx);
  const proposal = proposePlan(input);
  const graph = replacementGraph(proposal.candidates);
  const origins = await tx.select().from(planStepOrigins).where(eq(planStepOrigins.planId, ctx.plan.id));
  const proposalChanges: DateProposalChange[] = [];
  await syncDateProposals(tx, ctx, input, origins, change => { proposalChanges.push(change); });
  const stepIds = proposalChanges.map(change => change.stepId);
  const semanticKeys = proposalChanges.map(change => change.semanticKey);
  const hashes = proposalChanges.map(change => change.inputHash);
  const versions: (number | null)[] = proposalChanges.map(change => change.version);
  let createdCount = 0;
  for (const candidate of proposal.candidates) {
    if (!candidate.materialize || candidate.phase !== "pre_offer") continue;
    if (graph.blocked.has(candidateIdentity(candidate))) continue;
    // All history/tombstones reserve identity. Review/archives belong to 45b.
    if (origins.some(origin => origin.contextKey === candidate.contextKey && origin.semanticKey === candidate.semanticKey)) continue;
    // An explicit replacement is held for review; never create it beside its predecessor.
    if (candidate.replacesRuleIds.some(key => origins.some(origin => origin.contextKey === candidate.contextKey && origin.semanticKey === key))) continue;
    const generated = candidate.generatedFields;
    const [step] = await tx.insert(steps).values({
      planId: ctx.plan.id, dealId: null, createdByUserId: ctx.actor,
      title: generated.title, reason: generated.reason, ownerRole: generated.ownerRole, domain: generated.domain,
      sourceKind: generated.source.kind, sourceUrl: generated.source.url, sourceQuote: generated.source.quote,
      sourceLocator: generated.source.locator, sourceRuleKey: generated.source.ruleId, sourceRuleVersion: generated.source.ruleVersion,
    }).returning();
    if (step.planId !== ctx.plan.id || step.dealId !== null) throw new Error("Generated Step scope mismatch");
    await journalChange(tx, await captureBarrier(tx), { searchId: ctx.searchId, kind: "step.created", originId: step.id, actorUserId: ctx.actor, stepId: step.id });
    const [origin] = await tx.insert(planStepOrigins).values({
      stepId: step.id, planId: ctx.plan.id, contextKey: candidate.contextKey,
      originKind: candidate.originKind, semanticKey: candidate.semanticKey, originVersion: candidate.originVersion,
      phase: candidate.phase, inputHash: candidate.inputHash, generatedFields: candidate.generatedFields,
      dateProposal: candidate.dateProposal,
    }).returning();
    origins.push(origin); stepIds.push(step.id); semanticKeys.push(candidate.semanticKey); hashes.push(candidate.inputHash);
    createdCount++;
    versions.push(candidate.originKind === "rule" && candidate.originVersion ? Number(candidate.originVersion) : null);
  }
  if (!stepIds.length) return;
  const revision = readIntake(ctx.plan.facts).revision;
  await tx.insert(planEvents).values({
    planId: ctx.plan.id, actorUserId: ctx.actor, actorRole: ctx.role, event: "plan.steps_generated", createdAt: event.createdAt ?? new Date(),
    parentEventId: event.parentEventId ?? null, mutationId: event.parentEventId ? null : event.mutationId ?? null,
    payload: { command: event.command, contextKey: proposal.candidates.find(candidate => candidate.originKind !== "national")?.contextKey ?? "household", semanticKey: "generation", semanticKeys, stepIds, hashes, versions, revision, ...(proposalChanges.length ? { fields: ["dateProposal"] } : {}), ...(!event.parentEventId ? { result: { ok: true as const, revision } } : {}) },
  });
  return { msg: "plan steps generated", event: "plan.steps_generated", planId: ctx.plan.id, count: createdCount, refreshedCount: proposalChanges.length, revision };
}

// Build and Refresh intentionally share explicit, additive synchronization.
export async function generatePlan(actor: string | null, searchId: string, input: unknown, mode: "build" | "refresh" = "build") {
  let diagnostic: Parameters<typeof logEvent>[0] | undefined;
  const result = await withHouseholdContext(actor, searchId, async (tx, ctx) => {
    if (!isHousehold(ctx.role)) return denied("forbidden");
    const identity = z.object({ mutationId: z.uuid() }).safeParse(input);
    if (!identity.success) return denied("validation");
    const [previous] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.mutationId, identity.data.mutationId)));
    if (previous) {
      if (previous.actorUserId !== ctx.actor || previous.payload.command !== mode || !previous.payload.result) return denied("validation");
      return previous.payload.result;
    }
    const parsed = z.strictObject({ mutationId: z.uuid(), expectedRevision: z.number().int().nonnegative().optional() }).safeParse(input);
    if (!parsed.success) return denied("validation");
    const stored = ctx.plan.facts.intake;
    if (stored !== undefined && !intakeSchema.safeParse(stored).success) return { ok: false as const, code: "intake_unreadable" as const };
    const revision = readIntake(ctx.plan.facts).revision;
    if (parsed.data.expectedRevision !== undefined && parsed.data.expectedRevision !== revision) return { ok: false as const, code: "stale_revision" as const };
    if (mode === "refresh" && !await hasBuiltPlan(tx, ctx.plan.id)) return { ok: true as const, revision };
    diagnostic = await syncPlan(tx, ctx, { mutationId: parsed.data.mutationId, command: mode });
    return { ok: true as const, revision };
  });
  if (diagnostic) await logEvent(diagnostic);
  return result;
}

// In-memory preview only. No CORE ensure/reconciliation and no Step identities,
// raw facts, proposal maps or input hashes in either household or agent DTOs.
export async function readPlanPreview(actor: string | null, searchId: string, homeId?: string | null) {
  const access = await requirePlanAccess(actor, searchId, { mode: "render" });
  if (!access.ok) return access;
  if (homeId != null && !z.uuid().safeParse(homeId).success) return denied("not_found");
  return getDb().transaction(async tx => {
    if (!await searchAvailable(tx, searchId)) return denied("not_found");
    const [plan] = await tx.select().from(plans).where(eq(plans.searchId, searchId));
    const dealRows = plan ? await tx.select().from(deals).where(eq(deals.planId, plan.id)) : [];
    const selected = homeId === undefined ? currentPlanHomeId({ plan: { facts: plan?.facts ?? {} }, dealRows }) : homeId;
    const [home] = selected ? await tx.select().from(homes).where(and(eq(homes.id, selected), eq(homes.searchId, searchId))) : [];
    if (homeId && !home) return denied("not_found");
    const state = home ? currentJurisdictions(home).jurisdictionState : null;
    const evidence = await generationEvidence.load(tx, state);
    const proposal = proposePlan({ facts: plan?.facts ?? {}, home: home ?? null, packs: evidence.packs.filter(pack => pack.state === state), checks: evidence.checks, privateUse: await privateUseForSearch(tx, searchId), now: new Date() });
    const project = (candidate: typeof proposal.candidates[number]) => ({
      title: candidate.generatedFields.title, reason: candidate.generatedFields.reason, phase: candidate.phase,
      ownerRole: candidate.generatedFields.ownerRole, domain: candidate.generatedFields.domain,
      source: candidate.generatedFields.source, askRole: candidate.generatedFields.askRole, notice: proposal.notice,
      asOf: proposal.asOf, asOfZone: proposal.asOfZone, orderingGroup: 5 as const,
    });
    return { ok: true as const, built: plan ? await hasBuiltPlan(tx, plan.id) : false, steps: proposal.candidates.filter(candidate => candidate.phase === "pre_offer").map(project),
      later: [...proposal.candidates.filter(candidate => candidate.phase !== "pre_offer").map(project), { ...homesteadPreview, notice: proposal.notice }],
      guidance: proposal.guidance, notice: proposal.notice, refreshNotice: access.role === "agent" ? planCopy.householdRefresh : null,
      reviewGaps: replacementGraph(proposal.candidates).gaps.length ? [planCopy.ambiguousReplacement] : [],
      context: home ? { id: home.id, address: home.addressLine } : null,
    };
  });
}
