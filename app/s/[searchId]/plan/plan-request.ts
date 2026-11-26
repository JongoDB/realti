import type { PlanScreenBase } from "@/lib/plans/screen";
export type PlanCommand = "build" | "refresh" | "context";
export type PlanRequest = { key: string; input: { mutationId: string; expectedRevision?: number; homeId?: string; addressKey?: string } };
export function preparePlanRequest(previous: PlanRequest | null, searchId: string, command: PlanCommand, view: PlanScreenBase, newId: () => string): PlanRequest {
  const key = JSON.stringify([searchId, command, view.context?.id ?? null, view.context?.addressKey ?? null]);
  if (previous?.key === key) return previous;
  return { key, input: { mutationId: newId(), ...(view.revision === null ? {} : { expectedRevision: view.revision }), ...(command === "context" && view.context ? { homeId: view.context.id, addressKey: view.context.addressKey } : {}) } };
}
