import { z } from "zod";
import { dateSchema, factValueSchema, roles, type FactValue } from "../state-rules/model";

export const INTAKE_LIMIT = 128 * 1024;
export const confirmationStatement = "I confirmed this answer with this professional";
const confirmation = z.strictObject({ role: z.enum(roles), confirmedOn: dateSchema });
export const intakeFactSchema = factValueSchema.extend({
  recordedByUserId: z.string().nullable(),
  professionalConfirmation: confirmation.optional(),
});
export type IntakeFact = z.infer<typeof intakeFactSchema>;
export type Answers = Record<string, IntakeFact>;
export const intakeSchema = z.strictObject({
  schemaVersion: z.literal(1), revision: z.number().int().nonnegative(),
  contextHomeId: z.uuid().nullable(), targetMoveOn: dateSchema.nullable(),
  household: z.record(z.string(), intakeFactSchema),
  homes: z.record(z.uuid(), z.record(z.string().regex(/^[a-f0-9]{64}$/), z.record(z.string(), intakeFactSchema))),
});
export type Intake = z.infer<typeof intakeSchema>;
export function emptyIntake(): Intake {
  return { schemaVersion: 1, revision: 0, contextHomeId: null, targetMoveOn: null, household: {}, homes: {} };
}
export function readIntake(facts: { intake?: unknown }): Intake {
  const parsed = intakeSchema.safeParse(facts.intake);
  return parsed.success ? parsed.data : emptyIntake();
}
// Strict RULES envelopes do not accept our household-only recorder metadata.
export function rulesEnvelope(fact: IntakeFact): FactValue {
  return { value: fact.value, provenance: fact.provenance, asOf: fact.asOf };
}
export const coreHousehold = {
  financing_type: "household.financing",
  first_time_buyer: "household.firstTimeBuyer",
  home_to_sell: "household.homeToSell",
} as const;
export const legacyHome = { hoa_or_condo: "legacy.hoa_or_condo", well: "legacy.well", septic: "legacy.septic" } as const;
export const planEventNames = [
  "plan.facts_saved", "plan.context_changed", "plan.steps_generated", "plan.change_reviewed", "plan.step_removed",
  "step.date_confirmed", "step.date_changed", "step.assignment_changed", "step.edited",
  "step.started", "step.reset", "step.completed", "step.reopened",
] as const;
export type PlanEventName = typeof planEventNames[number];
export type IntakeResult = { ok: true; revision: number };
export type FactChange = { key: string; scope: string; provenance: FactValue["provenance"] | null; reported: boolean; removed?: true };
export type PlanCommand = "build" | "refresh" | "save" | "report" | "legacy" | "context" | "review" | "adopt" | "keep_proposal" | "remove" | "confirm_date";
export type PlanChangeChoice = "keep" | "replace" | "earlier" | "remove" | "keep_date" | "keep_earlier";
export type PlanChangeResult = { ok: true; stepId: string; successorStepId: string | null; choice: PlanChangeChoice; notices?: string[] };
export type StepDateResult = { ok: true; stepId: string; on: string; confirmedAt: string };
export type StepSourceReference = { kind: string; url: string | null; documentId: string | null; ruleKey: string | null; ruleVersion: string | null };
export type PlanEventPayload = {
  command?: PlanCommand;
  contextKey: string;
  semanticKey: string;
  revision?: number;
  changes?: FactChange[];
  result?: IntakeResult;
  stepIds?: string[];
  semanticKeys?: string[];
  choice?: PlanChangeChoice;
  fields?: string[];
  oldDate?: string | null;
  newDate?: string | null;
  note?: string;
  status?: string;
  hashes?: string[];
  versions?: (number | null)[];
  commandResult?: { ok: true; stepId: string; status: string; completedAt: string | null; completedByUserId: string | null; completedActorErased: boolean; updatedAt: string };
  reviewResult?: PlanChangeResult;
  dateResult?: StepDateResult;
  manualDateSourceEventId?: string;
  manualDateIntent?: true;
  sharing?: { shared: true; participantId: string };
  oldDerivation?: Record<string, unknown>;
  newDerivation?: Record<string, unknown>;
  sourceReferences?: { old: StepSourceReference; new: StepSourceReference };
  ownerRole?: string;
  oldAssignment?: { role: string; userId: string | null };
  newAssignment?: { role: string; userId: string | null };
};
