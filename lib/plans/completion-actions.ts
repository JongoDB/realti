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
export async function transitionStepAction(searchId: string, stepId: string, input: unknown) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  try {
    // Resource authorization is performed by the command. Never accept client identity.
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) return { ok: false as const, code: "validation" as const };
    const { action, ...options } = parsed.data;
    const result = await transitionStep(session.user.id, searchId, stepId, action, options);
    if (!result.ok) return result;
    revalidatePath(`/s/${searchId}/plan`, "layout");
    return await readStepCompletion(session.user.id, searchId, stepId);
  } catch {
    logEvent({ level: "error", msg: "step command failed", event: "plan.failed", searchId, stepId });
    return { ok: false as const, code: "failed" as const };
  }
}
