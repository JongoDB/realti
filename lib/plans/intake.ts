import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { homes, planEvents, plans, type PlanFacts } from "../db/schema";
import { withHouseholdContext, denied } from "../deals/context";
import { addressKey, currentJurisdictions } from "../jurisdictions/model";
import { logEvent } from "../log";
import { isHousehold } from "../roles";
import { dateSchema, nationalFacts, validateFacts } from "../state-rules/model";
import { hasBuiltPlan, syncPlan } from "./generation";
import { confirmationMaxOn } from "./confirmation-date";
import { propertyZone } from "../state-rules/periods";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { loadIntakeConfirmationContext, loadIntakeDeclarations } from "./pack-inputs";
import { confirmationStatement, coreHousehold, INTAKE_LIMIT, legacyHome, emptyIntake, intakeSchema, rulesEnvelope, type Answers, type FactChange, type Intake, type IntakeResult } from "./model";

const patchSchema = z.strictObject({
  mutationId: z.uuid(), expectedRevision: z.number().int().nonnegative().optional(),
  homeId: z.uuid().nullable().optional(), addressKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  targetMoveOn: dateSchema.nullable().optional(), answers: z.record(z.string(), z.unknown()),
});
const reportSchema = patchSchema.extend({
  confirmation: z.strictObject({ role: z.enum(["agent", "attorney", "title", "lender", "inspector", "insurance"]), confirmedOn: dateSchema, statement: z.literal(confirmationStatement) }),
}).refine(value => Object.keys(value.answers).length === 1, "Confirm one answer at a time");
const legacySchema = z.strictObject({
  financing_type: z.enum(["cash", "conventional", "fha", "va", "usda", "other"]).nullable().optional(),
  first_time_buyer: z.boolean().nullable().optional(), home_to_sell: z.boolean().nullable().optional(),
  hoa_or_condo: z.boolean().nullable().optional(), well: z.boolean().nullable().optional(), septic: z.boolean().nullable().optional(),
});
const failure = <C extends "intake_too_large" | "stale_revision" | "stale_context" | "intake_unreadable">(code: C) => ({ ok: false as const, code });

export const intakeDeclarations = loadIntakeDeclarations;

export function intakeWithinLimit(intake: Intake) {
  return Buffer.byteLength(JSON.stringify(intake), "utf8") <= INTAKE_LIMIT;
}

async function writeIntake(actor: string | null, searchId: string, input: unknown, mode: "save" | "report" | "legacy" | "context") {
  const diagnostics: Parameters<typeof logEvent>[0][] = [];
  const generated = (entry: Awaited<ReturnType<typeof syncPlan>>) => { if (entry) diagnostics.push(entry); };
  const result = await withHouseholdContext(actor, searchId, async (tx, ctx) => {
    if (!isHousehold(ctx.role)) return denied("forbidden");
    // Authorize and take CORE's Plan-first lock before replay or stale checks.
    const identity = z.object({ mutationId: z.uuid() }).safeParse(input);
    if (!identity.success) return denied("validation");
    const [previous] = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), eq(planEvents.mutationId, identity.data.mutationId)));
    if (previous) {
      if (previous.actorUserId !== ctx.actor || previous.payload.command !== mode || !previous.payload.result) return denied("validation");
      return previous.payload.result;
    }
    const parsed = (mode === "report" ? reportSchema : patchSchema).safeParse(input);
    if (!parsed.success) return denied("validation");
    const patch = parsed.data;
    if (mode === "context" && (!patch.homeId || !patch.addressKey || Object.keys(patch.answers).length || patch.targetMoveOn !== undefined)) return denied("validation");
    let intake = emptyIntake();
    if (ctx.plan.facts.intake !== undefined) {
      const stored = intakeSchema.safeParse(ctx.plan.facts.intake);
      if (!stored.success) {
        diagnostics.push({ level: "error", msg: "saved intake unreadable", event: "plan.failed", code: "intake_unreadable", planId: ctx.plan.id });
        return failure("intake_unreadable");
      }
      intake = stored.data;
    }
    const changes: FactChange[] = [];
    const savedHomes = await tx.select().from(homes).where(eq(homes.searchId, searchId));
    const currentAddresses = new Map(savedHomes.map(home => [home.id, addressKey(home)]));
    for (const [homeId, addresses] of Object.entries(intake.homes)) {
      for (const [savedKey, answers] of Object.entries(addresses)) {
        if (currentAddresses.get(homeId) === savedKey) continue;
        for (const answerKey of Object.keys(answers)) changes.push({ key: answerKey, scope: `home:${homeId}:${savedKey}`, provenance: null, reported: false, removed: true });
        delete addresses[savedKey];
      }
      if (!Object.keys(addresses).length) delete intake.homes[homeId];
    }
    if (intake.contextHomeId) {
      if (!currentAddresses.has(intake.contextHomeId)) {
        intake.contextHomeId = null;
        changes.push({ key: "contextHomeId", scope: "household", provenance: null, reported: false });
      }
    }
    const hasHomeAnswers = mode === "context" || Object.keys(patch.answers).some(key => !key.startsWith("household.") && !key.startsWith("legacy."));
    if (hasHomeAnswers && (!patch.homeId || !patch.addressKey)) return denied("validation");
    const home = hasHomeAnswers ? savedHomes.find(home => home.id === patch.homeId) : undefined;
    if (hasHomeAnswers && !home) return denied("not_found");
    const key = home ? addressKey(home) : null;
    if (home && patch.addressKey !== key) return failure("stale_context");
    const reported = "confirmation" in patch ? patch.confirmation as z.infer<typeof reportSchema>["confirmation"] : null;
    const dateHomeId = patch.homeId === undefined ? intake.contextHomeId : patch.homeId;
    const dateHome = home ?? savedHomes.find(home => home.id === dateHomeId);
    const confirmationContext = reported ? await loadIntakeConfirmationContext(tx, dateHome ? currentJurisdictions(dateHome).jurisdictionState : null) : null;
    const declarations = confirmationContext?.facts ?? await intakeDeclarations(tx, home ? currentJurisdictions(home).jurisdictionState : null);
    const byKey = new Map(declarations.map(d => [d.key, d]));
    const stamp = new Date();
    const asOf = stamp.toISOString();
    const zone = confirmationContext ? propertyZone(confirmationContext, toRulesFacts(ctx.plan.facts, dateHome ?? null, confirmationContext)) : null;
    if (reported && (reported.confirmedOn > confirmationMaxOn(stamp, zone) || Object.values(patch.answers).some(v => v == null || v === "unknown"))) return denied("validation");
    const facts: PlanFacts = { ...ctx.plan.facts };
    for (const [answerKey, value] of Object.entries(patch.answers)) {
      const legacy = Object.values(legacyHome).includes(answerKey as typeof legacyHome[keyof typeof legacyHome]);
      const national = Object.hasOwn(nationalFacts, answerKey) ? nationalFacts[answerKey] : undefined;
      const declaration = byKey.get(answerKey);
      // Geographic fields are read-only Census input. No client provenance is accepted.
      if ((!national && !declaration && !(mode === "legacy" && legacy)) || (answerKey.startsWith("home.") && !["home.hoa", "home.condo", "home.well", "home.septic", "home.propertyType", "home.units", "home.timeZone"].includes(answerKey))) return denied("validation");
      if (answerKey === "home.timeZone" && value != null && !reported) return denied("validation");
      if (reported) {
        const expected = declaration?.askRole ?? national?.askRole;
        if ((answerKey.startsWith("taxAttestations.") || answerKey === "home.timeZone") ? !["title", "attorney"].includes(reported.role) : reported.role !== expected) return denied("validation");
      }
      const household = answerKey.startsWith("household.") || legacy;
      let answers: Answers;
      if (household) answers = intake.household;
      else {
        intake.homes[home!.id] ??= {};
        intake.homes[home!.id][key!] ??= {};
        answers = intake.homes[home!.id][key!];
      }
      const unknown = value == null || (answerKey.startsWith("taxAttestations.") && value === "unknown");
      let answerChanged = !unknown || Object.hasOwn(answers, answerKey);
      if (unknown) delete answers[answerKey];
      else {
        const envelope = { value, provenance: reported ? "professional_confirmed" as const : "household_confirmed" as const, asOf, recordedByUserId: ctx.actor,
          ...(reported ? { professionalConfirmation: { role: reported.role, confirmedOn: reported.confirmedOn } } : {}) };
        try {
          if (legacy) z.boolean().parse(value);
          else validateFacts({ facts: declarations }, { [answerKey]: rulesEnvelope(envelope) });
        } catch { return denied("validation"); }
        answers[answerKey] = envelope;
      }
      // Keep CORE primitives compatible, but never infer a home from the legacy flags.
      for (const [core, mapped] of Object.entries({ ...coreHousehold, ...legacyHome })) if (mapped === answerKey) {
        if (unknown) {
          if (Object.hasOwn(facts, core)) answerChanged = true;
          delete (facts as Record<string, unknown>)[core];
        }
        else (facts as Record<string, unknown>)[core] = value;
      }
      if (answerChanged) changes.push({ key: answerKey, scope: household ? "household" : `home:${home!.id}:${key}`, provenance: unknown ? null : reported ? "professional_confirmed" : "household_confirmed", reported: !!reported });
    }
    if (patch.targetMoveOn !== undefined && patch.targetMoveOn !== intake.targetMoveOn) {
      intake.targetMoveOn = patch.targetMoveOn;
      changes.push({ key: "targetMoveOn", scope: "household", provenance: null, reported: false });
    }
    for (const [homeId, addresses] of Object.entries(intake.homes)) {
      for (const [savedKey, answers] of Object.entries(addresses)) if (!Object.keys(answers).length) delete addresses[savedKey];
      if (!Object.keys(addresses).length) delete intake.homes[homeId];
    }
    if (mode === "context") {
      const activeDeal = ctx.dealRows.find(deal => deal.status === "under_contract");
      if (activeDeal && activeDeal.homeId !== home!.id) return denied("forbidden");
      if (intake.contextHomeId !== home!.id) {
        intake.contextHomeId = home!.id;
        changes.push({ key: "contextHomeId", scope: "household", provenance: null, reported: false });
      }
    }
    if (patch.expectedRevision !== undefined && patch.expectedRevision !== intake.revision) return failure("stale_revision");
    if (changes.length === 0) {
      if (mode === "context") generated(await syncPlan(tx, ctx, { mutationId: patch.mutationId, command: mode }));
      return { ok: true as const, revision: intake.revision };
    }
    intake.revision++;
    if (!intakeWithinLimit(intake)) return failure("intake_too_large");
    facts.intake = intake;
    const result: IntakeResult = { ok: true, revision: intake.revision };
    const contextKey = home ? `home:${home.id}:${key}` : "household";
    await tx.update(plans).set({ facts, updatedAt: stamp }).where(eq(plans.id, ctx.plan.id));
    const [event] = await tx.insert(planEvents).values({ planId: ctx.plan.id, actorUserId: ctx.actor, actorRole: ctx.role,
      event: mode === "context" ? "plan.context_changed" : "plan.facts_saved", mutationId: patch.mutationId, createdAt: stamp,
      payload: { command: mode, contextKey, semanticKey: "intake", changes, revision: intake.revision, result },
    }).returning();
    if (mode === "context" || await hasBuiltPlan(tx, ctx.plan.id)) {
      generated(await syncPlan(tx, { ...ctx, plan: { ...ctx.plan, facts } }, { parentEventId: event.id, createdAt: event.createdAt, command: mode }));
    }
    return result;
  });
  for (const entry of diagnostics) await logEvent(entry);
  return result;
}

export async function saveIntake(actor: string | null, searchId: string, input: unknown) { return writeIntake(actor, searchId, input, "save"); }
export async function reportProfessionalConfirmation(actor: string | null, searchId: string, input: unknown) { return writeIntake(actor, searchId, input, "report"); }

// Compatibility boundary only: same authorization, validation, cap, provenance and events.
export async function saveLegacyPlanFacts(actor: string | null, searchId: string, input: unknown) {
  const parsed = legacySchema.safeParse(input);
  if (!parsed.success) {
    // Preserve CORE's authorization-before-validation result for existing callers.
    return withHouseholdContext(actor, searchId, async (_tx, ctx) => isHousehold(ctx.role) ? denied("validation") : denied("forbidden"));
  }
  const mapping = { ...coreHousehold, ...legacyHome };
  const answers = Object.fromEntries(Object.entries(parsed.data).map(([key, value]) => [mapping[key as keyof typeof mapping], value]));
  return writeIntake(actor, searchId, { mutationId: randomUUID(), answers }, "legacy");
}

// Context changes share intake's sole fact writer, revision/replay and cleanup.
export async function usePlanHome(actor: string | null, searchId: string, input: unknown) {
  const parsed = z.strictObject({ mutationId: z.uuid(), homeId: z.uuid(), addressKey: z.string().regex(/^[a-f0-9]{64}$/), expectedRevision: z.number().int().nonnegative().optional() }).safeParse(input);
  if (!parsed.success) return withHouseholdContext(actor, searchId, async (_tx, ctx) => isHousehold(ctx.role) ? denied("validation") : denied("forbidden"));
  return writeIntake(actor, searchId, { ...parsed.data, answers: {} }, "context");
}
