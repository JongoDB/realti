import { getAuthenticatorName } from "@better-auth/passkey";
import { isAPIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import { getAuth, requestMagicLink, signInWithCode } from "../auth";
import { getDb } from "../db/client";
import { session } from "../db/schema";

// The Account page's Passkeys (docs/specs/sign-in-and-account.md § Account page › Passkeys).
// Listing, renaming, and removing go through Better Auth's passkey endpoints with the request's
// headers, so its session and ownership checks apply. Adding one happens in the browser.

// What the page gets of a passkey. Never its public key or credential id.
export type PasskeySummary = { id: string; label: string; createdAt: Date | null; backedUp: boolean };

export const passkeyNameMax = 60;

const unnamed = "Passkey";

// Its own name, else the authenticator's ("Google Password Manager"), else "Passkey".
function label(row: { name?: string | null; aaguid?: string | null }) {
  return row.name?.trim() || getAuthenticatorName(row.aaguid ?? undefined) || unnamed;
}

// The viewer's passkeys, newest first.
export async function listPasskeys(headers: Headers): Promise<PasskeySummary[]> {
  const rows = await getAuth().api.listPasskeys({ headers });
  return rows
    .map((row) => ({
      id: row.id,
      label: label(row),
      createdAt: row.createdAt ? new Date(row.createdAt) : null,
      backedUp: row.backedUp,
    }))
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) || a.id.localeCompare(b.id));
}

async function signedIn(headers: Headers) {
  return getAuth().api.getSession({ headers });
}

// Better Auth answers 404 for a passkey that isn't there and 401 for someone else's. Both read
// as not_found, as a device that isn't the viewer's does.
async function ownPasskey(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (isAPIError(error) && [401, 403, 404].includes(error.statusCode)) {
      return { ok: false as const, code: "not_found" as const };
    }
    throw error;
  }
  return { ok: true as const };
}

// Rename: 1 to 60 characters once trimmed.
export async function renamePasskey(headers: Headers, id: string, name: string) {
  if (!(await signedIn(headers))) return { ok: false as const, code: "unauthenticated" as const };
  if (typeof id !== "string" || id.length === 0) return { ok: false as const, code: "not_found" as const };
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed.length === 0 || trimmed.length > passkeyNameMax) return { ok: false as const, code: "validation" as const };
  return ownPasskey(() => getAuth().api.updatePasskey({ body: { id, name: trimmed }, headers }));
}

// Remove. It stays on the device; Realti just stops accepting it.
export async function removePasskey(headers: Headers, id: string) {
  if (!(await signedIn(headers))) return { ok: false as const, code: "unauthenticated" as const };
  if (typeof id !== "string" || id.length === 0) return { ok: false as const, code: "not_found" as const };
  return ownPasskey(() => getAuth().api.deletePasskey({ body: { id }, headers }));
}

// "Confirm it's you" for a session older than 24 hours: the usual sign-in email (link and code)
// to the session's own address, so the 5-per-hour cap applies. Its link comes back to /account.
export async function sendConfirmCode(headers: Headers, origin: string) {
  const current = await signedIn(headers);
  if (!current) return { ok: false as const, code: "unauthenticated" as const };
  const result = await requestMagicLink({ email: current.user.email, callbackUrl: "/account", origin, headers, errorToLogin: true });
  if (!result.ok) return result;
  return { ok: true as const };
}

// Signs in again with the emailed code, for the session's own email, which gives a fresh session
// cookie (through nextCookies), then deletes the session it replaced.
export async function confirmWithCode(headers: Headers, code: string) {
  const current = await signedIn(headers);
  if (!current) return { ok: false as const, code: "unauthenticated" as const };
  const result = await signInWithCode({ email: current.user.email, code, headers });
  if (!result.ok) return result;
  await getDb()
    .delete(session)
    .where(and(eq(session.id, current.session.id), eq(session.userId, current.user.id)));
  return { ok: true as const };
}
