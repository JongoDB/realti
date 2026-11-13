"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { resumeOptionalEmail, stopOptionalEmail } from "@/lib/notifications/preferences";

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
