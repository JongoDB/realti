"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { logEvent } from "@/lib/log";
import { reportProfessionalConfirmation, saveIntake } from "@/lib/plans/intake";

async function run(searchId: string, input: unknown, report: boolean) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  const id = z.uuid().safeParse(searchId);
  if (!id.success) return { ok: false as const, code: "validation" as const };
  try {
    const result = await (report ? reportProfessionalConfirmation : saveIntake)(session.user.id, searchId, input);
    if (result.ok) {
      revalidatePath(`/s/${searchId}/plan/intake`);
      revalidatePath(`/s/${searchId}/plan`);
    }
    return result;
  } catch {
    logEvent({ level: "error", msg: "plan intake save failed", event: "plan.failed", searchId: id.data });
    return { ok: false as const, code: "failed" as const };
  }
}
export async function saveIntakeAction(searchId: string, input: unknown) { return run(searchId, input, false); }
export async function reportConfirmationAction(searchId: string, input: unknown) { return run(searchId, input, true); }
