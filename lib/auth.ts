import { getEnv } from "./env-runtime";
import { expo } from "@better-auth/expo";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, lastLoginMethod, magicLink, oneTimeToken } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";
import { deviceLabel } from "./account/device-label";
import { acceptedCallbackUrl, isSafeCallbackUrl, loginErrorCallback } from "./callback-url";
import { getDb, type AppDatabase } from "./db/client";
import { authSchema, session as sessionTable } from "./db/schema";
import { allowlistBlocks, deliverMagicLink } from "./email/send-magic-link";
import { authOrigin, isSafeErrorCallback } from "./native/auth-callbacks";
import { signInCodeError, type SignInCodeError } from "./native/sign-in-errors";
import { authLogger } from "./observability/console";
import { sessionCookieName } from "./session-cookie";
import { signInCodeLength, signInCodeSeconds } from "./sign-in-code";
import { authLimitError, authLimitFailure, type AuthLimitFailure } from "./auth-limits";
import { authHttpLimit, magicLinkRequestLimit, magicLinkVerifyLimit } from "./limits";
import { createLimitStore, LimitStorageError } from "./rate-limits";
import { logEvent } from "./log";

export { isSafeCallbackUrl, sessionCookieName };

const sessionSeconds = 60 * 60 * 24 * 30;
const updateAgeSeconds = 60 * 60 * 24;
const freshAgeSeconds = 60 * 60 * 24;

// Adding a passkey needs a session from the last 24 hours (docs/specs/sign-in-and-account.md
// § Decisions), measured the way Better Auth's freshSessionMiddleware does: from when the session
// was created, not from its last use.
export function isFreshSession(createdAt: Date, now: Date = new Date()) {
  return now.getTime() - createdAt.getTime() < freshAgeSeconds * 1000;
}

// Passkeys belong to the host in BETTER_AUTH_URL, so beta and production keep separate ones. The
// origin is pinned too, so the one a passkey is checked against never comes from a request header
// (docs/specs/sign-in-and-account.md § Auth configuration). Tests supply an explicit origin.
export function passkeyRelyingParty(baseUrl: string) {
  const url = new URL(baseUrl);
  return { rpID: url.hostname, origin: url.origin };
}

// Every HTTP path emailOTP adds except POST /sign-in/email-otp (docs/specs/sign-in-and-account.md
// § Auth configuration). They would send or check codes outside the allowlist and the 5-per-hour
// cap. Taken from the plugin's endpoints in better-auth 1.7.7; tests/auth/sign-in-code.test.ts
// fails when an upgrade adds one.
export const disabledEmailOtpPaths = [
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
] as const;

export function createAuth(database: AppDatabase) {
  const env = getEnv();
  const secure = process.env.NODE_ENV === "production";
  const limits = createLimitStore(database, env.AUTH_SECRET);
  const deployed = env.VERCEL_ENV !== undefined || env.VERCEL !== undefined;
  const httpLimitsEnabled = deployed || (env.localE2E ? env.E2E_AUTH_LIMITS === "on" : secure);
  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.AUTH_SECRET,
    database: drizzleAdapter(database, {
      provider: "pg",
      schema: authSchema,
    }),
    session: {
      expiresIn: sessionSeconds,
      updateAge: updateAgeSeconds,
      freshAge: freshAgeSeconds,
    },
    trustedOrigins: ["realti://"],
    rateLimit: {
      enabled: httpLimitsEnabled,
      ...authHttpLimit,
      customStorage: { consume: limits.consume },
      customRules: { "/magic-link/verify": magicLinkVerifyLimit },
    },
    disabledPaths: [...disabledEmailOtpPaths, "/one-time-token/generate", "/one-time-token/verify", "/expo-authorization-proxy"],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const origin = authOrigin();
        const query = ctx.request ? new URL(ctx.request.url).searchParams : null;
        // Core routes such as /reset-password/:token remain registered even with
        // password sign-in off. Every auth endpoint needs the same callback policy.
        for (const field of ["callbackURL", "newUserCallbackURL", "errorCallbackURL", "redirectTo", "callbackUrl"] as const) {
          if ((query?.getAll(field).length ?? 0) > 1) {
            throw new APIError("BAD_REQUEST", { message: "invalid_callback", code: "invalid_callback" });
          }
          const values: unknown[] = [ctx.body?.[field], ctx.query?.[field], ...(query?.getAll(field) ?? [])];
          for (const value of values) {
            if (value === undefined) continue;
            const safe = field === "errorCallbackURL"
              ? isSafeErrorCallback(value, origin)
              : typeof value === "string" && isSafeCallbackUrl(value, origin);
            if (!safe) throw new APIError("BAD_REQUEST", { message: "invalid_callback", code: "invalid_callback" });
          }
        }
        const scope = ctx.path === "/sign-in/magic-link" ? "magic_link_request"
          : ctx.path === "/sign-in/email-otp" ? "sign_in_code" : null;
        if (scope && typeof ctx.body?.email === "string") {
          const email = ctx.body.email.trim().toLowerCase();
          if (!z.email().safeParse(email).success) return;
          try {
            const result = await limits.reserve(scope, email);
            if (!result.allowed) throw authLimitError({ ok: false, code: "auth_rate", retryAfter: result.retryAfter ?? 1 });
          } catch (error) {
            if (!(error instanceof LimitStorageError)) throw error;
            await logEvent({ error, level: "error", msg: "auth limit storage unavailable", event: "auth.failed" });
            throw authLimitError({ ok: false, code: "limit_unavailable" }, error);
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const verifying = ctx.path === "/one-time-token/verify";
        if (!verifying && ctx.path !== "/one-time-token/generate") return;
        // The plugin sets a 30-day cookie even before checking session expiry.
        // Remove it before nextCookies() can flush it, including on API errors.
        if (verifying) ctx.context.responseHeaders?.delete("set-cookie");
        if (isAPIError(ctx.context.returned)) return;
        const current = verifying ? ctx.context.newSession : ctx.context.session;
        if (!current || current.session.expiresAt.getTime() <= Date.now()) return;
        // Renew the Keychain and web-view copies only for the row's remaining life.
        const maxAge = Math.floor((current.session.expiresAt.getTime() - Date.now()) / 1000);
        await setSessionCookie(ctx, current, false, { maxAge });
      }),
    },
    advanced: {
      ipAddress: {
        // An unrecognized address uses Better Auth's shared per-path bucket. Ordinary
        // forwarded headers are never a source of identity, including on self-hosted servers.
        ipAddressHeaders: env.VERCEL !== undefined ? ["x-vercel-forwarded-for"]
          : env.localE2E ? ["x-realti-test-ip"] : [],
      },
      useSecureCookies: secure,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure,
      },
    },
    logger: authLogger,
    plugins: [
      magicLink({
        expiresIn: 60 * 15,
        storeToken: "hashed",
        rateLimit: magicLinkRequestLimit,
        sendMagicLink: async ({ email, token, metadata }, ctx) => {
          await deliverMagicLink({ email, token, metadata,
            callbackURL: ctx?.body?.callbackURL,
            newUserCallbackURL: ctx?.body?.newUserCallbackURL,
            errorCallbackURL: ctx?.body?.errorCallbackURL,
          });
        },
      }),
      // Checks the code from the sign-in email. deliverMagicLink writes the codes, so this
      // plugin never sends one.
      emailOTP({
        otpLength: signInCodeLength,
        expiresIn: signInCodeSeconds,
        allowedAttempts: 3,
        storeOTP: "hashed",
        disableSignUp: false,
        sendVerificationOTP: async () => {
          throw new Error("email OTP is sent only inside the magic-link email");
        },
      }),
      passkey({
        ...passkeyRelyingParty(env.BETTER_AUTH_URL),
        rpName: "Realti",
        registration: {
          // A new passkey is named for the browser that made it, such as "Safari on iPhone". The
          // name isn't sent with the request: the client would also hand it to the browser as the
          // passkey's account name, which the device's passkey list and autofill show in place of
          // the email.
          afterVerification: ({ ctx }) => ({ name: deviceLabel(ctx.headers?.get("user-agent")) }),
        },
      }),
      // The last_used_login_method cookie, which PasskeyOffer reads after an email sign-in.
      lastLoginMethod(),
      expo(),
      oneTimeToken({ expiresIn: 1, storeToken: "hashed" }),
      // Last, so auth.api calls in server actions set their cookies on the response.
      nextCookies(),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;

let cached: Auth | null = null;

export function resetAuthForTests() {
  cached = null;
}

export function getAuth() {
  getEnv();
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
  metadata?: { client: "app" };
}): Promise<{ ok: true; code: "check_email" } | { ok: false; code: "validation" | "no_access" } | AuthLimitFailure> {
  const email = input.email.trim().toLowerCase();
  if (!z.email().safeParse(email).success) return { ok: false, code: "validation" };
  if (await allowlistBlocks(email)) return { ok: false, code: "no_access" };
  const callbackURL = acceptedCallbackUrl(input.callbackUrl, input.origin);
  const requestHeaders = new Headers(input.headers);
  if (!requestHeaders.has("origin") && !requestHeaders.has("referer")) {
    requestHeaders.set("origin", new URL(input.origin).origin);
  }
  try {
    await getAuth().api.signInMagicLink({
      body: input.errorToLogin
        ? { email, callbackURL, errorCallbackURL: loginErrorCallback(callbackURL), metadata: input.metadata }
        : { email, callbackURL, metadata: input.metadata },
      headers: requestHeaders,
    });
  } catch (error) {
    const failure = authLimitFailure(error);
    if (failure) return failure;
    throw error;
  }
  return { ok: true, code: "check_email" };
}

export type { SignInCodeError } from "./native/sign-in-errors";

// Signs in with the 6-digit code from the sign-in email, on the device where it's typed
// (docs/specs/sign-in-and-account.md § Entering the code). Anything but digits is dropped first;
// a code that isn't six digits never reaches Better Auth, so it costs no try. The session cookie
// is set through nextCookies(). Errors other than a wrong or used-up code throw.
export async function signInWithCode(input: {
  email: string;
  code: string;
  headers?: Headers;
}): Promise<{ ok: true } | { ok: false; code: SignInCodeError; retryAfter?: number }> {
  const email = input.email.trim().toLowerCase();
  const otp = input.code.replace(/\D/g, "");
  if (otp.length !== signInCodeLength || !z.email().safeParse(email).success) return { ok: false, code: "code_invalid" };
  try {
    await getAuth().api.signInEmailOTP({ body: { email, otp }, headers: input.headers ?? (await headers()) });
  } catch (error) {
    const failure = authLimitFailure(error);
    if (failure) return failure;
    const code = isAPIError(error) ? error.body?.code : undefined;
    const mapped = signInCodeError(code);
    if (mapped) return { ok: false, code: mapped };
    throw error;
  }
  return { ok: true };
}
