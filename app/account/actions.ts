"use server";

import { revalidatePath } from "next/cache";
import { signOutDevice, signOutOtherDevices, type Viewer } from "@/lib/account/devices";
import { getSession } from "@/lib/auth";
import type { ErrorCode } from "@/lib/errors";
import { setDisplayName } from "@/lib/members";

type Fail = { ok: false; code: ErrorCode };

export type DisplayNameResult = { ok: true } | { ok: false; code: ErrorCode; field?: "name"; name?: string };

async function viewer(): Promise<Viewer | null> {
  const session = await getSession();
  return session ? { userId: session.user.id, sessionId: session.session.id } : null;
}

// Profile's Save name (docs/specs/sign-in-and-account.md § Account page). The name shows in every
// search the viewer is in, so every /s page refreshes along with this one.
export async function setDisplayNameAction(
  _previous: DisplayNameResult | null,
  formData: FormData,
): Promise<DisplayNameResult> {
  const value = formData.get("name");
  const name = typeof value === "string" ? value : "";
  const result = await setDisplayName((await viewer())?.userId ?? null, name);
  if (!result.ok) {
    return result.code === "validation"
      ? { ok: false, code: "validation", field: "name", name }
      : { ok: false, code: result.code };
  }
  revalidatePath("/account");
  revalidatePath("/s/[searchId]", "layout");
  return { ok: true };
}

// A device row's Sign out.
export async function signOutDeviceAction(sessionId: string): Promise<{ ok: true } | Fail> {
  if (typeof sessionId !== "string" || sessionId.length === 0) return { ok: false, code: "not_found" };
  const result = await signOutDevice(await viewer(), sessionId);
  if (!result.ok) return result;
  revalidatePath("/account");
  return { ok: true };
}

// Sign out of all other devices.
export async function signOutOtherDevicesAction(): Promise<{ ok: true; count: number } | Fail> {
  const result = await signOutOtherDevices(await viewer());
  if (!result.ok) return result;
  revalidatePath("/account");
  return result;
}
