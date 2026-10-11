// Matches Better Auth's session cookie for this process, including the __Secure- prefix in production.
export const sessionCookieName =
  process.env.NODE_ENV === "production"
    ? "__Secure-better-auth.session_token"
    : "better-auth.session_token";
