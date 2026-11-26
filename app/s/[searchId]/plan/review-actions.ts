"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { reviewPlanChange, adoptPlanProposal, keepPlanProposal, removePlanStep } from "@/lib/plans/review";
import { confirmStepDate, readStepDateProposal } from "@/lib/plans/dates";
import { readPlanStepDetail, presentPlanDateProposal } from "@/lib/plans/screen";

async function mutate<T extends { ok: boolean }>(searchId: string, command: (actor: string) => Promise<T>) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  try {
    const result = await command(session.user.id);
    if (result.ok) revalidatePath(`/s/${searchId}/plan`, "layout");
    return result;
  } catch (error) {
    logEvent({ level: "error", msg: "plan generation failed", event: "plan.failed", searchId, error });
    return { ok: false as const, code: "failed" as const };
  }
}
export async function reviewPlanChangeAction(searchId: string, stepId: string, input: unknown) {
  return mutate(searchId, actor => reviewPlanChange(actor, searchId, stepId, input));
}
export async function adoptPlanProposalAction(searchId: string, input: unknown) {
  return mutate(searchId, actor => adoptPlanProposal(actor, searchId, input));
}
export async function keepPlanProposalAction(searchId: string, input: unknown) {
  return mutate(searchId, actor => keepPlanProposal(actor, searchId, input));
}
export async function removePlanStepAction(searchId: string, stepId: string, input: unknown) {
  return mutate(searchId, actor => removePlanStep(actor, searchId, stepId, input));
}
export async function readDateConfirmationAction(searchId: string, stepId: string) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  try {
    const detail = await readPlanStepDetail(session.user.id, searchId, stepId);
    if (!detail.ok) return detail;
    const view = await readStepDateProposal(session.user.id, searchId, stepId);
    if (!view.ok) return view;
    // The title/owner consent and the RULES tokens must describe the same Step.
    if (detail.completion.version !== view.expectedVersion) return { ok: false as const, code: "stale_step" as const };
    return { ok: true as const, title: detail.row.title, eligible: view.eligible,
      expectedVersion: view.expectedVersion, expectedProposalHash: view.expectedProposalHash,
      date: presentPlanDateProposal(view.proposal, view.questions, detail.dateCalendar), source: detail.row.source };
  } catch (error) {
    logEvent({ level: "error", msg: "plan generation failed", event: "plan.failed", searchId, error });
    return { ok: false as const, code: "failed" as const };
  }
}
export async function confirmStepDateAction(searchId: string, stepId: string, input: unknown) {
  // A stale proposal is never used as consent. The dialog reloads its complete
  // authorized presentation before offering another explicit confirmation.
  const result = await mutate(searchId, actor => confirmStepDate(actor, searchId, stepId, input));
  if (!result.ok) return { ok: false as const, code: result.code };
  return result;
}
