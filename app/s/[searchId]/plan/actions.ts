"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { generatePlan } from "@/lib/plans/generation";
import { usePlanHome as selectPlanHome } from "@/lib/plans/intake";

async function run(searchId: string, input: unknown, command: "build" | "refresh" | "context") {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  try {
    const result = command === "context" ? await selectPlanHome(session.user.id, searchId, input) : await generatePlan(session.user.id, searchId, input, command);
    if (result.ok) {
      revalidatePath(`/s/${searchId}/plan`);
      revalidatePath(`/s/${searchId}/plan/intake`);
    }
    return result;
  } catch (error) {
    logEvent({ level: "error", msg: "plan generation failed", event: "plan.failed", searchId, error });
    return { ok: false as const, code: "failed" as const };
  }
}
export async function buildPlanAction(searchId: string, input: unknown) { return run(searchId, input, "build"); }
export async function refreshPlanAction(searchId: string, input: unknown) { return run(searchId, input, "refresh"); }
export async function usePlanHomeAction(searchId: string, input: unknown) { return run(searchId, input, "context"); }
