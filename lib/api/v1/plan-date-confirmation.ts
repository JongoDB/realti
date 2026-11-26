import "server-only";
import { readStepDateProposal } from "../../plans/dates";
import { presentPlanDateProposal, readPlanStepDetail } from "../../plans/screen";
import { admitPlanStep } from "./plan-admission";
import { projectPlanDate, projectPlanSource } from "./plan-read";

export async function readPlanDateConsent(actor: string | null, searchId: string, stepId: string, expectedVersion: string) {
  const access = await admitPlanStep(actor, searchId, stepId);
  if (!access.ok) return access;
  const detail = await readPlanStepDetail(access.userId, searchId, stepId);
  if (!detail.ok) return detail;
  const proposal = await readStepDateProposal(access.userId, searchId, stepId);
  const current = await admitPlanStep(access.userId, searchId, stepId);
  if (!current.ok) return current;
  if (current.role !== access.role) return { ok: false, code: "not_found" } as const;
  if (!proposal.ok) return proposal;
  if (expectedVersion !== detail.completion.version || expectedVersion !== proposal.expectedVersion) {
    return { ok: false, code: "stale_step" } as const;
  }
  return {
    ok: true as const, stepId: proposal.stepId, title: detail.row.title, eligible: proposal.eligible,
    expectedVersion: proposal.expectedVersion, expectedProposalHash: proposal.expectedProposalHash,
    date: projectPlanDate(presentPlanDateProposal(proposal.proposal, proposal.questions, detail.dateCalendar)),
    source: projectPlanSource(detail.row.source),
  };
}
