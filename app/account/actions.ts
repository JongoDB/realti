"use server";

import { getEnv } from "@/lib/env";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect, RedirectType } from "next/navigation";
import { signOutDevice, signOutOtherDevices, type Viewer } from "@/lib/account/devices";
import { confirmWithCode, removePasskey, renamePasskey, sendConfirmCode } from "@/lib/account/passkeys";
import { getSession } from "@/lib/auth";
import type { ErrorCode } from "@/lib/errors";
import { logEvent } from "@/lib/log";
import { setDisplayName } from "@/lib/members";

type Fail = { ok: false; code: ErrorCode; retryAfter?: number };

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

// A passkey row's Rename (docs/specs/sign-in-and-account.md § Account page › Passkeys).
export async function renamePasskeyAction(id: string, name: string): Promise<{ ok: true } | Fail> {
  const result = await renamePasskey(await headers(), id, typeof name === "string" ? name : "");
  if (!result.ok) return result;
  revalidatePath("/account");
  return { ok: true };
}

// A passkey row's Remove.
export async function removePasskeyAction(id: string): Promise<{ ok: true } | Fail> {
  const result = await removePasskey(await headers(), id);
  if (!result.ok) return result;
  revalidatePath("/account");
  return { ok: true };
}

// Confirm it's you's Email me a code.
export async function sendConfirmCodeAction(): Promise<{ ok: true } | Fail> {
  const origin = getEnv().BETTER_AUTH_URL;
  return sendConfirmCode(await headers(), origin);
}

// The emailed code, entered under Confirm it's you. Success comes back to /account with a fresh
// session, where Add a passkey waits for a click: the browser starts WebAuthn only on one. A null
// code is a failure that isn't the code's fault.
export async function confirmWithCodeAction(code: string): Promise<{ ok: false; code: ErrorCode | null; retryAfter?: number }> {
  let result: Awaited<ReturnType<typeof confirmWithCode>>;
  try {
    result = await confirmWithCode(await headers(), typeof code === "string" ? code : "");
  } catch (error) {
    await logEvent({ error, level: "error", msg: "confirm code failed", event: "auth.code_failed" });
    return { ok: false, code: null };
  }
  if (!result.ok) return result;
  redirect("/account", RedirectType.replace);
}
