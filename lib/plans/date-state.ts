import { and, desc, eq, inArray } from "drizzle-orm";
import { planEvents } from "../db/schema";
import type { Context, Step } from "../deals/context";
import { isPgUuid } from "../data-rights/uuid";
import { isHousehold } from "../roles";
import { canonicalJson } from "../state-rules/model";
import type { DomainTx } from "./commands";

export type StepDateState =
  | { kind: "none" }
  | { kind: "legacy"; on: string }
  | { kind: "manual"; on: string; sourceEventId: string; setAt: string; setByUserId: string | null }
  | { kind: "confirmed"; on: string; sourceEventId: string; confirmedAt: string; confirmedByUserId: string | null };
type DateEvent = typeof planEvents.$inferSelect;
const derivationKeys = ["countsFromOn", "countsFromKey", "periodDays", "dayBasis", "countingConvention"] as const;
export function stepDateDerivation(step: Step) {
  return Object.fromEntries(derivationKeys.map(key => [key, step[key]]));
}
export function stepDateSource(step: Step) {
  return { kind: step.sourceKind, url: step.sourceUrl, documentId: step.sourceDocumentId, ruleKey: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion };
}
function matches(event: DateEvent, step: Step) {
  const derivation = event.payload.newDerivation;
  return event.payload.newDate === step.dueOn && derivation !== undefined
    && derivationKeys.every(key => Object.hasOwn(derivation, key) && canonicalJson(derivation[key]) === canonicalJson(step[key]));
}
function originalManual(event: DateEvent, on: string) {
  return event.event === "step.date_changed" && event.payload.manualDateSourceEventId === undefined
    && isHousehold(event.actorRole) && event.payload.newDate === on && (event.payload.manualDateIntent === true || event.payload.fields?.includes("dueOn"))
    && derivationKeys.every(key => event.payload.newDerivation?.[key] === null);
}

// One batch for the latest date events, one for original manual references.
// References are canonical UUIDs, same Plan, and exactly one hop: no traversal.
export async function readStepDateStates(tx: DomainTx, ctx: Pick<Context, "plan">, steps: Step[]): Promise<Map<string, StepDateState>> {
  const result = new Map<string, StepDateState>();
  if (!steps.length) return result;
  const events = await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), inArray(planEvents.stepId, steps.map(step => step.id)), inArray(planEvents.event, ["step.date_changed", "step.date_confirmed"])))
    .orderBy(desc(planEvents.createdAt), desc(planEvents.id));
  const latest = new Map<string, DateEvent>();
  for (const event of events) if (event.stepId && !latest.has(event.stepId)) latest.set(event.stepId, event);
  const refs = [...new Set([...latest.values()].map(event => event.payload.manualDateSourceEventId).filter(isPgUuid))];
  const sources = refs.length ? await tx.select().from(planEvents).where(and(eq(planEvents.planId, ctx.plan.id), inArray(planEvents.id, refs))) : [];
  return stepDateStatesFromEvents(steps, events, sources);
}

/** Pure projection of the same authoritative date-event rows used by batch reads. */
export function stepDateStatesFromEvents(steps: Step[], events: DateEvent[], sources: DateEvent[]): Map<string, StepDateState> {
  const result = new Map<string, StepDateState>();
  const latest = new Map<string, DateEvent>();
  for (const event of events) if (event.stepId && !latest.has(event.stepId)) latest.set(event.stepId, event);
  const originals = new Map(sources.map(event => [event.id, event]));
  for (const step of steps) {
    if (step.dueOn === null) { result.set(step.id, { kind: "none" }); continue; }
    let state: StepDateState = { kind: "legacy", on: step.dueOn };
    const event = latest.get(step.id);
    if (event && matches(event, step)) {
      if (event.event === "step.date_confirmed" && isHousehold(event.actorRole) && event.payload.sourceReferences?.new
        && canonicalJson(event.payload.sourceReferences.new) === canonicalJson(stepDateSource(step))) {
        state = { kind: "confirmed", on: step.dueOn, sourceEventId: event.id, confirmedAt: event.createdAt.toISOString(), confirmedByUserId: event.actorErased ? null : event.actorUserId };
      } else if (derivationKeys.every(key => step[key] === null)) {
        const source = event.payload.manualDateSourceEventId === undefined ? event : originals.get(event.payload.manualDateSourceEventId);
        if (source && source.createdAt <= event.createdAt && originalManual(source, step.dueOn)) state = { kind: "manual", on: step.dueOn, sourceEventId: source.id, setAt: source.createdAt.toISOString(), setByUserId: source.actorErased ? null : source.actorUserId };
      }
    }
    result.set(step.id, state);
  }
  return result;
}
export async function readStepDateState(tx: DomainTx, ctx: Pick<Context, "plan">, step: Step): Promise<StepDateState> {
  return (await readStepDateStates(tx, ctx, [step])).get(step.id)!;
}
