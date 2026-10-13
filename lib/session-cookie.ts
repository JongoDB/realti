// Better Auth adds the __Secure- prefix when useSecureCookies is on, which lib/auth.ts does in
// production, so the cookie is one name or the other, never both.
export const sessionCookieSecure = process.env.NODE_ENV === "production";

export const sessionCookieName = sessionCookieSecure
  ? "__Secure-better-auth.session_token"
  : "better-auth.session_token";
