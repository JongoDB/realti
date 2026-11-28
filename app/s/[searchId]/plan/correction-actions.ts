"use server";

import { getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { submitCorrection } from "@/lib/state-rules/corrections";

// Suggest a correction (docs/specs/state-rules.md, RLT-40). The command re-checks every rule;
// nothing here reads or logs the submitted values.
export async function submitCorrectionAction(searchId: string, input: unknown) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  try {
    return await submitCorrection(session.user.id, searchId, input);
  } catch (error) {
    logEvent({ level: "error", msg: "plan command failed", event: "plan.failed", searchId, error });
    return { ok: false as const, code: "failed" as const };
  }
}
