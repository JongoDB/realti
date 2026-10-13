import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";
import { acceptedCallbackUrl, isSafeCallbackUrl, loginErrorCallback } from "./callback-url";
import { getDb, type AppDatabase } from "./db/client";
import { authSchema, session as sessionTable } from "./db/schema";
import { deliverMagicLink } from "./email/send-magic-link";
import { redactForLog } from "./log";
import { sessionCookieName } from "./session-cookie";

export { isSafeCallbackUrl, sessionCookieName };

const sessionSeconds = 60 * 60 * 24 * 30;
const updateAgeSeconds = 60 * 60 * 24;

function createAuth(database: AppDatabase) {
  const secure = process.env.NODE_ENV === "production";
  return betterAuth({
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.AUTH_SECRET,
    database: drizzleAdapter(database, {
      provider: "pg",
      schema: authSchema,
    }),
    session: {
      expiresIn: sessionSeconds,
      updateAge: updateAgeSeconds,
    },
    advanced: {
      useSecureCookies: secure,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure,
      },
    },
    logger: {
      level: "warn",
      log(level, message, ...args) {
        const text = redactForLog(
          [message, ...args.map((arg) => (typeof arg === "string" ? arg : ""))].join(" "),
        );
        if (level === "error") console.error(text);
        else if (level === "warn") console.warn(text);
      },
    },
    plugins: [
      magicLink({
        expiresIn: 60 * 15,
        storeToken: "hashed",
        rateLimit: { window: 60 * 60, max: 1000 },
        sendMagicLink: async ({ email, url, token }) => {
          await deliverMagicLink({ email, url, token });
        },
      }),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;

let cached: Auth | null = null;

export function resetAuthForTests() {
  cached = null;
}

export function getAuth() {
  cached ??= createAuth(getDb());
  return cached;
}

export async function getSession() {
  return getAuth().api.getSession({ headers: await headers() });
}

export async function endSession() {
  const hdrs = await headers();
  const current = await getAuth().api.getSession({ headers: hdrs });
  try {
    await getAuth().api.signOut({ headers: hdrs });
  } catch {}
  if (!current?.user.id) return;
  const still = await getAuth().api.getSession({ headers: hdrs });
  // Clear remaining sessions for this user when one is still readable.
  if (still) await getDb().delete(sessionTable).where(eq(sessionTable.userId, current.user.id));
}

export async function requestMagicLink(input: {
  email: string;
  callbackUrl?: string | null;
  origin: string;
  headers?: Headers;
  // Sign in's own links: an expired or used link returns to /login with Better Auth's ?error=
  // (docs/specs/ui-overhaul.md § Sign in). Without it the error lands on the callback, as the
  // invite page's links do, so the raw invite token never goes into a query string.
  errorToLogin?: boolean;
}): Promise<{ ok: true; code: "check_email" } | { ok: false; code: "validation" }> {
  const email = input.email.trim().toLowerCase();
  if (!z.email().safeParse(email).success) return { ok: false, code: "validation" };
  const callbackURL = acceptedCallbackUrl(input.callbackUrl, input.origin);
  const requestHeaders = new Headers(input.headers);
  if (!requestHeaders.has("origin") && !requestHeaders.has("referer")) {
    requestHeaders.set("origin", new URL(input.origin).origin);
  }
  await getAuth().api.signInMagicLink({
    body: input.errorToLogin
      ? { email, callbackURL, errorCallbackURL: loginErrorCallback(callbackURL) }
      : { email, callbackURL },
    headers: requestHeaders,
  });
  return { ok: true, code: "check_email" };
}
