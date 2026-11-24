// Reviewed fixed diagnostics from application callers and Better Auth 1.7.7.
// Raw messages and string arguments never enter this allowlist.
export const diagnosticMessages: Readonly<Record<string, readonly string[]>> = {
  "auth.code_failed": [
    "confirm code failed",
    "invite sign-in code failed",
    "sign-in code failed"
  ],
  "auth.signup_blocked": [
    "signup blocked by allowlist"
  ],
  "authz.denied": [
    "membership denied",
    "collaboration denied",
    "offer denied"
  ],
  "authz.repair_deferred": [
    "deal revocation repair deferred"
  ],
  "email.failed": [
    "magic link email failed",
    "invite email failed",
    "offer email failed"
  ],
  "blob.failed": [
    "photo configuration invalid"
  ],
  "home.updated": [
    "listing photos stored"
  ],
  "plan.failed": [
    "plan generation failed",
    "plan intake save failed",
    "step command failed",
    "saved intake unreadable"
  ],
  "rules.source_registered": [
    "Public rule source registered"
  ],
  "rules.ingested": [
    "Rule source checked"
  ],
  "rules.ingestion_postponed": [
    "Rule source check postponed"
  ],
  "rules.ingestion_failed": [
    "Rule source check failed"
  ],
  "offer.sent": [
    "sent"
  ],
  "offer.acknowledged": [
    "acknowledged"
  ],
  "offer.withdrawn": [
    "withdrawn"
  ],
  "step.edited": [
    "step command recorded"
  ],
  "step.assignment_changed": [
    "step command recorded"
  ],
  "step.date_changed": [
    "step command recorded"
  ],
  "step.completed": [
    "step command recorded"
  ],
  "step.started": [
    "step command recorded"
  ],
  "step.reset": [
    "step command recorded"
  ],
  "step.reopened": [
    "step command recorded"
  ]
};
export const authMessages = new Set([
  "Blocked cross-site navigation login attempt (CSRF protection)",
  "Error pruning rate limit rows",
  "Rate limiting could not determine a client IP and is falling back to a single shared per-path bucket. Ensure your runtime forwards a trusted client IP header, then set `advanced.ipAddress.ipAddressHeaders` or `advanced.ipAddress.trustedProxies` so the address can be resolved.",
  "Provider not found. Make sure to add the provider in your auth config",
  "Provider does not support id token verification",
  "Invalid id token",
  "Failed to get user info",
  "INVALID_CALLBACK_REQUEST",
  "State not found",
  "Code not found",
  "OAuth provider not found",
  "OAuth issuer mismatch",
  "OAuth id_token nonce binding required but no expected nonce was found in state",
  "Unable to get user info",
  "Unable to derive provider account identity",
  "No callback URL found",
  "Verification email isn't enabled.",
  "Reset password isn't enabled.Please pass an emailAndPassword.sendResetPassword function in your auth config!",
  "Reset Password: User not found",
  "INTERNAL_SERVER_ERROR",
  "Email and password is not enabled. Make sure to enable it in the options on you `auth.ts` file. Check `https://better-auth.com/docs/authentication/email-password` for more!",
  "User not found",
  "Password not found",
  "Invalid password",
  "Failed to create session",
  "Failed to read session from database",
  "Failed to delete session from database",
  "Failed to create provider logout URL",
  "Failed to create user",
  "Delete user is disabled. Enable it in the options",
  "Change email is disabled.",
  "Email is the same",
  "[better-auth] Warning: your BETTER_AUTH_SECRET should be at least 32 characters long for adequate security. Generate one with `npx auth secret` or `openssl rand -base64 32`.",
  "[better-auth] Warning: your BETTER_AUTH_SECRET appears low-entropy. Use a randomly generated secret for production.",
  "[better-auth] Base URL is not set. Set the baseURL option or BETTER_AUTH_URL env, or use a dynamic baseURL with allowedHosts for multi-host setups. Without it the origin is derived from the incoming request, and callbacks and redirects may not work correctly.",
  "[better-auth] Misconfiguration detected.\nYou are using the memory DB with generateId: false.\nThis will cause no id to be generated for any model.\nMost of the features of Better Auth will not work correctly.",
  "[better-auth] `session.cookieCache.refreshCache` is enabled while `database` or `secondaryStorage` is configured. `refreshCache` is meant for stateless (DB-less) setups. Disabling `refreshCache` \u2014 remove it from your config to silence this warning.",
  "Failed to run background task:",
  "[better-auth] Warning: the current secret appears low-entropy. Use a randomly generated secret for production.",
  "Cookie cache payload failed schema validation",
  "Adapter does not correctly implement transaction function, patching it automatically. Please update your adapter implementation.",
  "Could not determine database type, defaulting to sqlite. Please provide a type in the database options to avoid this.",
  "Only kysely adapter is supported for migrations. You can use `generate` command to generate the schema, if you're using a different adapter.",
  "Failed to delete committed user sessions from secondary storage",
  "Unable to run validateUserInfo: missing endpoint context",
  "Failed to mirror committed session to secondary storage",
  "Session not found in secondary storage",
  "Active sessions list not found in secondary storage",
  "Failed to refresh committed user sessions in secondary storage",
  "Unable to link account - untrusted provider",
  "Better auth was unable to query your database.\nError: ",
  "OAuth account references a missing user. Repair the account before retrying authentication.",
  "Unable to link account",
  "Could not update user info during OAuth sign in; preserving existing user for session.",
  "Unable to create OAuth user",
  "Failed to send OAuth verification email",
  "Could not update user info on account link",
  "Failed to create verification",
  "Failed to parse state",
  "send email verification is not implemented",
  "Use the /email-otp/request-email-change endpoint to send OTP for changing email",
  "Change email with OTP is disabled.",
  "OTP provided but not required for verifying current email. If you want to require OTP verification for current email, please set the changeEmail.verifyCurrentEmail option to true in the configuration",
  "Failed to update lastLoginMethod",
  "[LastLoginMethod] Error in beforeStoreCookie hook",
  "Password is too short",
  "Password is too long",
  "validateUserInfo callback threw",
  "Failed to verify registration",
  "Failed to verify authentication"
]);
