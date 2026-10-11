import { applySetCookies } from "better-auth/cookies";
import { getSession, requestMagicLink, sessionCookieName } from "../../lib/auth";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { setTestRequestHeaders } from "./request-headers";

export async function signIn(email: string, mailer: MemoryMailer) {
  const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
  const before = mailer.sent.length;
  const requested = await requestMagicLink({ email, origin, callbackUrl: "/" });
  if (!requested.ok) throw new Error(requested.code);
  const message = mailer.sent[before];
  if (!message) throw new Error("magic link was not sent");
  const link = message.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error("magic link url missing");
  const token = new URL(link).searchParams.get("token");
  if (!token) throw new Error("magic link token missing");
  const { getAuth } = await import("../../lib/auth");
  const verified = (await getAuth().api.magicLinkVerify({
    query: { token },
    headers: new Headers({ origin }),
    returnHeaders: true,
  } as never)) as { headers: Headers };
  const headerList = verified.headers;
  const setCookies =
    typeof headerList.getSetCookie === "function"
      ? headerList.getSetCookie()
      : [headerList.get("set-cookie")].filter((value): value is string => Boolean(value));
  const requestHeaders = new Headers();
  applySetCookies(requestHeaders, setCookies);
  if (!requestHeaders.get("cookie")?.includes(sessionCookieName)) {
    throw new Error(`session cookie ${sessionCookieName} was not set`);
  }
  setTestRequestHeaders(requestHeaders);
  const session = await getSession();
  if (!session) throw new Error("session was not established");
  return { userId: session.user.id, email: session.user.email };
}
