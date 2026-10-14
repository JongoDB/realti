import { createHash, randomInt, randomUUID } from "node:crypto";
import type { getDb } from "./db/client";
import { verification } from "./db/schema";

type Db = ReturnType<typeof getDb>;
type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const signInCodeLength = 6;
export const signInCodeSeconds = 60 * 15;

export function newSignInCode() {
  return randomInt(0, 10 ** signInCodeLength)
    .toString()
    .padStart(signInCodeLength, "0");
}

// The code in the sign-in email (docs/specs/sign-in-and-account.md § Email code), written the way
// Better Auth's emailOTP createVerificationOTP writes one with storeOTP "hashed": identifier
// "sign-in-otp-<email>", value "<base64url SHA-256 of the code, unpadded>:<tries used>". Its
// signInEmailOTP reads only the newest row, so this one replaces any code mailed before it.
// deliverMagicLink writes it with its own transaction: Better Auth's adapter would need a second
// connection while that transaction holds the lock, which a single-connection PGlite never frees.
export async function storeSignInCode(db: Db | DbTx, email: string, code: string) {
  const now = new Date();
  const id = randomUUID();
  await db.insert(verification).values({
    id,
    identifier: `sign-in-otp-${email}`,
    value: `${createHash("sha256").update(code).digest("base64url")}:0`,
    expiresAt: new Date(now.getTime() + signInCodeSeconds * 1000),
    createdAt: now,
    updatedAt: now,
  });
  return id;
}
