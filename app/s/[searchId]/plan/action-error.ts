import { planCopy as copy, completionCopy } from "@/lib/copy/plan";
export function planActionError(code: string) {
  if (code === "stale_review") return copy.reviewStale;
  if (code === "stale_proposal") return copy.dateProposalStale;
  if (code === "stale_step") return completionCopy.stale;
  if (code === "step_read_only") return completionCopy.readOnly;
  if (code === "generated_step_requires_removal") return copy.generatedRemoval;
  if (code === "date_ineligible") return copy.dateIneligible;
  if (code === "date_unresolved") return copy.dateUnresolved;
  if (code === "date_review_required") return copy.dateReviewRequired;
  if (code === "stale_plan" || code === "stale_revision") return copy.stale;
  if (code === "stale_context") return copy.contextStale;
  if (code === "validation") return copy.invalid;
  if (code === "intake_unreadable") return copy.unreadable;
  if (["not_found", "forbidden", "unauthenticated"].includes(code)) return completionCopy.denied;
  return copy.actionFailed;
}
