const invitePath = /\/invite\/[^/?#\s]+/g;
const callbackQuery = /([?&](?:callbackUrl|callbackURL)=)([^&\s]+)/gi;
const inviteToken = /^[0-9a-f]{64}$/i;
const magicLinkUrl = /https?:\/\/\S+/gi;
const tokenQuery = /([?&]token=)[^&\s]+/gi;

export function redactForLog(value: string): string {
  const redactedQuery = value.replace(callbackQuery, (match, prefix: string, raw: string) => {
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
    if (decoded.includes("/invite/") || inviteToken.test(decoded)) return `${prefix}[invite]`;
    return match;
  });
  return redactedQuery
    .replace(invitePath, "/invite/[invite]")
    .replace(tokenQuery, "$1[redacted]")
    .replace(magicLinkUrl, "[url]");
}

type LogLevel = "info" | "warn" | "error";

type LogEventName =
  | "search.created"
  | "invite.created"
  | "invite.accepted"
  | "invite.revoked"
  | "member.removed"
  | "home.created"
  | "home.updated"
  | "home.deleted"
  | "vote.upserted"
  | "offer.sent"
  | "offer.acknowledged"
  | "offer.withdrawn"
  | "criterion.created"
  | "criterion.deleted"
  | "brief.saved"
  | "authz.denied"
  | "authz.repair_deferred"
  | "auth.signup_blocked"
  | "auth.code_failed"
  | "email.failed"
  | "blob.failed";

export function logEvent(entry: {
  level?: LogLevel;
  msg: string;
  event: LogEventName;
  userId?: string | null;
  searchId?: string | null;
  homeId?: string | null;
  offerIntentId?: string | null;
  code?: string | null;
  email?: string | null;
}) {
  const payload: Record<string, string> = {
    level: entry.level ?? "info",
    msg: redactForLog(entry.msg),
    event: entry.event,
  };
  if (entry.userId) payload.userId = entry.userId;
  if (entry.searchId) payload.searchId = entry.searchId;
  if (entry.homeId) payload.homeId = entry.homeId;
  if (entry.offerIntentId) payload.offerIntentId = entry.offerIntentId;
  if (entry.code) payload.code = entry.code;
  if (entry.email) payload.email = redactForLog(entry.email);
  console.log(JSON.stringify(payload));
}
