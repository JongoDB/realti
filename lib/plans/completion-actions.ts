"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getSession } from "../auth";
import { logEvent } from "../log";
import { transitionStep } from "../steps/commands";
import { readStepCompletion } from "./completion";

const inputSchema = z.strictObject({
  action: z.enum(["start", "complete", "reopen"]), mutationId: z.uuid(), expectedVersion: z.string(), note: z.string().optional(),
});
const requestSchema = z.strictObject({ searchId: z.uuid(), stepId: z.uuid(), input: inputSchema });
export async function transitionStepAction(searchId: string, stepId: string, input: unknown) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  const parsed = requestSchema.safeParse({ searchId, stepId, input });
  if (!parsed.success) return { ok: false as const, code: "validation" as const };
  const { searchId: validSearchId, stepId: validStepId } = parsed.data;
  const { action, ...options } = parsed.data.input;
  try {
    const result = await transitionStep(session.user.id, validSearchId, validStepId, action, options);
    if (!result.ok) return result;
    revalidatePath(`/s/${validSearchId}/plan`, "layout");
    return await readStepCompletion(session.user.id, validSearchId, validStepId);
  } catch {
    logEvent({ level: "error", msg: "step command failed", event: "plan.failed", searchId: validSearchId, stepId: validStepId });
    return { ok: false as const, code: "failed" as const };
  }
}
