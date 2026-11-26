import type { Resolution } from "../jurisdictions/resolve-home";

// Shared by the detail page and the explicit native check. This is a decision
// to enqueue the existing continuation, not a provider/claim status.
export const homeFactsSkipStatuses = ["denied", "raced", "interrupted", "pending"] as const;

export function shouldScheduleHomeFacts(status: Resolution["status"]): boolean {
  return !homeFactsSkipStatuses.some(skipped => skipped === status);
}
