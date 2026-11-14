import type { PlanEventName } from "./plans/model";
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
  | PlanEventName
  | "plan.failed"
  | "notification.run"
  | "notification.claim"
  | "notification.accepted"
  | "notification.skipped"
  | "notification.failed"
  | "notification.unknown"
  | "notification.webhook"
  | "search.created"
  | "invite.created"
  | "invite.accepted"
  | "invite.revoked"
  | "member.removed"
  | "member.left"
  | "home.created"
  | "home.updated"
  | "home.deleted"
  | "home.remove_failed"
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
  | "blob.failed"
  | "rules.source_registered"
  | "rules.ingested"
  | "rules.ingestion_failed"
  | "rules.ingestion_postponed";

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
  planId?: string;
  stepId?: string;
  dealId?: string;
  mutationId?: string;
  revision?: number;
  count?: number;
  version?: number;
  ruleId?: string;
  ruleVersion?: number;
  sourceId?: string;
  jobId?: string;
  durationMs?: number;
  contentHash?: string;
  inputTokens?: number;
  outputTokens?: number;
  costMicros?: number;
  runId?: string;
  deliveryId?: string;
  reason?: string;
}) {
  if (entry.event.startsWith("notification.")) {
    // Positive runtime projection, including a fixed message. No legacy msg,
    // email, user IDs, provider payloads or arbitrary extra keys can pass here.
    const messages: Record<string, string> = {
      "notification.run": "Notification run", "notification.claim": "Notification claimed",
      "notification.accepted": "Notification accepted", "notification.skipped": "Notification skipped",
      "notification.failed": "Notification failed", "notification.unknown": "Notification outcome unknown",
      "notification.webhook": "Mail webhook processed",
    };
    const msg = messages[entry.event]; if (!msg) return;
    const safe: Record<string, string | number> = { level: ["notification.failed", "notification.unknown"].includes(entry.event) ? "warn" : "info", event: entry.event, msg };
    for (const key of ["runId", "deliveryId"] as const) if (entry[key] && /^[0-9a-f-]{36}$/i.test(entry[key])) safe[key] = entry[key];
    for (const key of ["count", "durationMs"] as const) if (Number.isSafeInteger(entry[key]) && entry[key]! >= 0) safe[key] = entry[key]!;
    if (entry.reason && ["preference_read_failed", "mail_key_unavailable", "mail_key_mismatch", "sent", "delivered", "delayed", "failed", "bounced", "complained", "suppressed", "ineligible", "expired", "transport", "timeout", "server", "concurrent", "rate_limit", "daily_quota", "monthly_quota", "configuration", "payload_mismatch", "recipient", "schema", "retry_window", "attempt_limit"].includes(entry.reason)) safe.reason = entry.reason;
    console.log(JSON.stringify(safe)); return;
  }
  const payload: Record<string, string | number> = {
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
  // Explicit allowlist: snapshots, quotes, prompts and provider bodies never
  // become log fields, even when a caller supplies additional runtime keys.
  if (entry.ruleId && /^[A-Za-z0-9._-]{1,200}$/.test(entry.ruleId)) payload.ruleId = entry.ruleId;
  if (entry.sourceId && /^[A-Za-z0-9._-]{1,200}$/.test(entry.sourceId)) payload.sourceId = entry.sourceId;
  if (entry.jobId && /^[A-Za-z0-9._-]{1,200}$/.test(entry.jobId)) payload.jobId = entry.jobId;
  if (entry.contentHash && /^[a-f0-9]{64}$/.test(entry.contentHash)) payload.contentHash = entry.contentHash;
  for (const key of ["planId", "stepId", "dealId", "mutationId"] as const) {
    const value = entry[key];
    if (value && /^[0-9a-f-]{36}$/i.test(value)) payload[key] = value;
  }
  for (const key of ["revision", "count", "version", "ruleVersion", "durationMs", "inputTokens", "outputTokens", "costMicros"] as const) {
    const value = entry[key];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) payload[key] = value;
  }
  console.log(JSON.stringify(payload));
}
