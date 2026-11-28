import { diagnosticMessages, authMessages } from "./observability/messages";
import type { PlanEventName } from "./plans/model";
import { serializeError, safeCode } from "./observability/serialize";
import { normalizeRoute } from "./observability/routes";
import { captureError } from "./observability/capture";
import { releaseName } from "./observability/sentry";
const invitePath = /\/invite\/[^/?#\s]+/g;
const callbackQuery = /([?&](?:callbackUrl|callbackURL)=)([^&\s]+)/gi;
const inviteToken = /^[0-9a-f]{64}$/i;
const magicLinkUrl = /https?:\/\/\S+/gi;
const tokenQuery = /([?&]token=)[^&\s]+/gi;
const ruleModels = new Set(["anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5", "claude-sonnet-5-5", "claude-opus-5-5"]);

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
    .replace(magicLinkUrl, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]");
}

type LogLevel = "info" | "warn" | "error";

type LogEventName =
  | PlanEventName
  | "plan.failed"
  | "data_rights.failed"
  | "limit.failed"
  | "api.failed"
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
  | "listing.site_control_unavailable"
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
  | "auth.failed"
  | "console.warn"
  | "console.error"
  | "rules.source_registered"
  | "rules.ingested"
  | "rules.ingestion_failed"
  | "rules.recrawl_failed"
  | "rules.ingestion_postponed"
  | "rules.ai_drafted"
  | "rules.ai_checked"
  | "rules.ai_failed"
  | "rules.status_changed";

const messages: Record<LogEventName, string> = {
  "plan.failed": "plan command failed",
  "data_rights.failed": "Data rights inventory quarantined",
  "limit.failed": "Limit storage failed",
  "api.failed": "API request failed",
  "notification.run": "Notification run",
  "notification.claim": "Notification claimed",
  "notification.accepted": "Notification accepted",
  "notification.skipped": "Notification skipped",
  "notification.failed": "Notification failed",
  "notification.unknown": "Notification outcome unknown",
  "notification.webhook": "Mail webhook processed",
  "search.created": "search created",
  "invite.created": "invite created",
  "invite.accepted": "invite accepted",
  "invite.revoked": "invite revoked",
  "member.removed": "member removed",
  "member.left": "member left",
  "home.created": "home created",
  "home.updated": "home updated",
  "home.deleted": "home deleted",
  "vote.upserted": "vote upserted",
  "offer.sent": "offer sent",
  "offer.acknowledged": "offer acknowledged",
  "offer.withdrawn": "offer withdrawn",
  "criterion.created": "criterion created",
  "criterion.deleted": "criterion deleted",
  "brief.saved": "brief saved",
  "authz.denied": "authz denied",
  "authz.repair_deferred": "authz repair deferred",
  "auth.signup_blocked": "auth signup blocked",
  "auth.code_failed": "auth code failed",
  "email.failed": "email failed",
  "blob.failed": "blob delete failed",
  "auth.failed": "auth failed",
  "console.warn": "console warn",
  "console.error": "console error",
  "home.remove_failed": "home removal failed",
  "listing.site_control_unavailable": "listing site control unavailable",
  "rules.source_registered": "rules source registered",
  "rules.ingested": "rules ingested",
  "rules.ingestion_failed": "rules ingestion failed",
  "rules.recrawl_failed": "rules recrawl failed",
  "rules.ingestion_postponed": "rules ingestion postponed",
  "rules.ai_drafted": "rules AI drafted",
  "rules.ai_checked": "rules AI checked",
  "rules.ai_failed": "rules AI failed",
  "rules.status_changed": "rules status changed",
  "plan.facts_saved": "plan facts saved",
  "plan.context_changed": "plan context changed",
  "plan.steps_generated": "plan steps generated",
  "plan.change_reviewed": "plan change reviewed",
  "plan.step_removed": "plan step removed",
  "step.date_confirmed": "step date confirmed",
  "step.date_changed": "step date changed",
  "step.assignment_changed": "step assignment changed",
  "step.edited": "step edited",
  "step.started": "step started",
  "step.reset": "step reset",
  "step.completed": "step completed",
  "step.reopened": "step reopened",
};

export function logEvent(entry: {
  level?: LogLevel;
  error?: unknown;
  route?: string;
  msg: string;
  event: LogEventName;
  userId?: string | null;
  searchId?: string | null;
  homeId?: string | null;
  offerIntentId?: string | null;
  code?: string | null;
  planId?: string;
  stepId?: string;
  dealId?: string;
  mutationId?: string;
  revision?: number;
  count?: number;
  refreshedCount?: number;
  version?: number;
  ruleId?: string;
  ruleVersion?: number;
  sourceId?: string;
  jobId?: string;
  durationMs?: number;
  contentHash?: string;
  evidenceHash?: string;
  promptHash?: string;
  inputHash?: string;
  schemaVersion?: number;
  effort?: "low" | "medium";
  requestedModel?: string;
  returnedModel?: string;
  provider?: string;
  requestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  costMicros?: number;
  reservedCostMicros?: number;
  actualCostMicros?: number;
  runId?: string;
  deliveryId?: string;
  reason?: string;
}, write?: (line: string) => void) {
  try {
    const event = entry.event;
    const level = entry.level;
    const reason = entry.reason;
    const message = entry.msg;
    if (typeof event !== "string" || !Object.hasOwn(messages, event)) return;
    const payload: Record<string, unknown> = {
      level: ["info", "warn", "error"].includes(level ?? "") ? level : "info",
      msg: typeof message === "string" && (diagnosticMessages[event]?.includes(message) || event === "auth.failed" && authMessages.has(message)) ? redactForLog(message) : messages[event],
      event: event,
    };
    const notification = event.startsWith("notification.");
    if (notification) payload.level = ["notification.failed", "notification.unknown"].includes(event) ? "warn" : "info";
    for (const key of notification ? ["runId", "deliveryId"] as const : ["userId", "searchId", "homeId", "offerIntentId", "planId", "stepId", "dealId", "mutationId"] as const) {
      const value = entry[key];
      if (typeof value !== "string") continue;
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
      const authId = key === "userId" && /^[A-Za-z0-9]{32}$/.test(value);
      const legacyId = !["userId", "searchId", "homeId", "offerIntentId"].includes(key) && /^[0-9a-f-]{36}$/i.test(value);
      if (uuid || authId || legacyId) payload[key] = value;
    }
    if (!notification) {
      for (const key of ["ruleId", "sourceId", "jobId"] as const) {
        const value = entry[key];
        if (typeof value === "string" && /^[A-Za-z0-9._-]{1,200}$/.test(value)) payload[key] = value;
      }
    }
    if (!notification) {
      for (const key of ["contentHash", "evidenceHash", "promptHash", "inputHash"] as const) {
        const value = entry[key];
        if (typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) payload[key] = value;
      }
      for (const key of ["requestedModel", "returnedModel"] as const) {
        const value = entry[key];
        if (typeof value === "string" && ruleModels.has(value)) payload[key] = value;
      }
      if (entry.provider === "anthropic") payload.provider = entry.provider;
      if (entry.effort === "low" || entry.effort === "medium") payload.effort = entry.effort;
      const requestId = entry.requestId;
      if (typeof requestId === "string" && /^req_[A-Za-z0-9_-]{1,120}$/.test(requestId)) payload.requestId = requestId;
    }
    for (const key of notification ? ["count", "durationMs"] as const : ["revision", "count", "refreshedCount", "version", "ruleVersion", "durationMs", "inputTokens", "outputTokens", "costMicros", "reservedCostMicros", "actualCostMicros", "schemaVersion"] as const) {
      const value = entry[key];
      if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) payload[key] = value;
    }
    if (reason && ["preference_read_failed", "mail_key_unavailable", "mail_key_mismatch", "sent", "delivered", "delayed", "failed", "bounced", "complained", "suppressed", "ineligible", "expired", "transport", "timeout", "server", "concurrent", "rate_limit", "daily_quota", "monthly_quota", "configuration", "payload_mismatch", "recipient", "schema", "retry_window", "attempt_limit"].includes(reason)) payload.reason = reason;
    if (entry.code) payload.code = safeCode(entry.code);
    const route = normalizeRoute(entry.route);
    if (route) payload.route = route;
    let report: Promise<void> | undefined;
    if (entry.error !== undefined) {
      const error = serializeError(entry.error);
      if (error) payload.error = error;
      const correlationId = crypto.randomUUID().replaceAll("-", "");
      payload.correlationId = correlationId;
      payload.release = releaseName();
      if (event !== "console.warn" && event !== "console.error") report = captureError(entry.error, { route, handled: true, correlationId });
    }
    const line = JSON.stringify(payload);
    if (write) write(line);
    else if (payload.level === "warn" || payload.level === "error") process.stderr.write(`${line}\n`);
    else console.log(line);
    return report;
  } catch { /* A diagnostic failure never changes application behavior. */ }
}
