"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { z } from "zod";
import { preferenceInput, resumeOptionalEmail, savePreferences, stopOptionalEmail } from "@/lib/notifications/preferences";

const reminderInput = z.strictObject({ reminders: z.boolean(), copies: z.boolean() });

export async function saveNotificationPreferencesAction(searchId: string, input: unknown) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  const parsed = preferenceInput.safeParse(input);
  if (!z.uuid().safeParse(searchId).success || !parsed.success) return { ok: false as const, code: "validation" as const };
  try {
    const result = await savePreferences(session.user.id, searchId, parsed.data);
    if (!result.ok) return { ok: false as const, code: result.code };
    revalidatePath("/notifications");
    return { ok: true as const };
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

export async function saveReminderPreferencesAction(searchId: string, input: unknown) {
  const session = await getSession();
  if (!session) return { ok: false as const, code: "unauthenticated" as const };
  const parsed = reminderInput.safeParse(input);
  if (!z.uuid().safeParse(searchId).success || !parsed.success) return { ok: false as const, code: "validation" as const };
  try {
    const result = await savePreferences(session.user.id, searchId, {
      reminders: parsed.data.reminders, copies: parsed.data.reminders && parsed.data.copies,
    }, { preserveEffectiveDigest: true });
    if (!result.ok) return result;
    revalidatePath("/notifications");
    return { ok: true as const };
  } catch {
    return { ok: false as const, code: "failed" as const };
  }
}

async function updateOptionalEmail(stop: boolean) {
  const session = await getSession();
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent("/notifications")}`);
  try {
    if (stop) await stopOptionalEmail(session.user.id);
    else await resumeOptionalEmail(session.user.id);
  } catch {
    redirect("/notifications?status=error");
  }
  revalidatePath("/notifications");
  redirect("/notifications?status=updated");
}

// Identity always comes from the session, never from submitted fields.
export async function stopOptionalEmailAction(_formData: FormData) {
  void _formData; // Submitted identity is deliberately ignored.
  await updateOptionalEmail(true);
}

export async function resumeOptionalEmailAction(_formData: FormData) {
  void _formData; // Submitted identity is deliberately ignored.
  await updateOptionalEmail(false);
}
