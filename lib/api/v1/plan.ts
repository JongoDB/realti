import { z } from "zod";
import { apiResponseSchema } from "./common";
import { planDateSchema, planSourceSchema } from "./plan-view-schema";

export const planParamsSchema = z.strictObject({ searchId: z.string() });
export const planStepParamsSchema = z.strictObject({ searchId: z.string(), stepId: z.string() });
const expectedVersion = z.string().min(1).max(4096);
export const planVersionQuerySchema = z.strictObject({ expectedVersion });
export const transitionPlanStepRequestSchema = z.strictObject({
  action: z.enum(["start", "complete", "reopen"]), mutationId: z.uuid(), expectedVersion,
  // The command trims first, then applies its Unicode character limit.
  note: z.string().optional(),
});
export const confirmPlanDateRequestSchema = z.strictObject({
  mutationId: z.uuid(), expectedVersion,
  expectedProposalHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export const removePlanStepRequestSchema = z.strictObject({ mutationId: z.uuid(), expectedVersion });
export const planMutationResponseSchema = apiResponseSchema(z.object({ stepId: z.string() }));
export const planDateConfirmationResponseSchema = apiResponseSchema(z.object({
  stepId: z.string(), title: z.string(), eligible: z.boolean(), expectedVersion,
  expectedProposalHash: z.string().nullable(), date: planDateSchema, source: planSourceSchema,
}));
export { planResponseSchema, planStepResponseSchema, type PlanData, type PlanStepData } from "./plan-view-schema";
