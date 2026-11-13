"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { generatePlan } from "@/lib/plans/generation";
import { usePlanHome } from "@/lib/plans/intake";

async function run(searchId: string, input: unknown, context: boolean) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  try {
    const result = await (context ? usePlanHome : generatePlan)(session.user.id, searchId, input);
    if (result.ok) {
      revalidatePath(`/s/${searchId}/plan`);
      revalidatePath(`/s/${searchId}/plan/intake`);
    }
    return result;
  } catch {
    logEvent({ level: "error", msg: "plan generation failed", event: "plan.failed", searchId });
    return { ok: false as const, code: "failed" as const };
  }
}
export async function buildPlanAction(searchId: string, input: unknown) { return run(searchId, input, false); }
export async function refreshPlanAction(searchId: string, input: unknown) { return run(searchId, input, false); }
export async function usePlanHomeAction(searchId: string, input: unknown) { return run(searchId, input, true); }
