import { errorCodes } from "../errors";

const classes = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError", "APIError", "AIError", "MailFailure", "LimitStorageError", "AbortError", "TimeoutError"]);
const codes = new Set<string>([
  // Fixed AI/review outcomes only; prompts, findings and provider bodies are never codes.
  "ambiguous_quote", "version_exists",
  "disabled", "input_too_large", "invalid_input", "invalid_output", "refusal", "max_tokens", "incomplete", "privacy_evidence", "provider_denied",
  "allowance_scope", "attempt_limit", "billing_unsettled", "check_not_passed", "content_mismatch", "dates_missing", "evidence_missing", "evidence_stale", "invalid_transition", "item_resolved", "quote_invalid", "retired_rule", "stale_check", "stale_rule", "unresolved_finding",
  // Public source-ingestion outcomes; provider response strings remain private.
  "already_attempted", "billing_cooldown", "billing_or_job_pending", "billing_settled", "blocked_content", "budget_exhausted", "content_type", "crawl_delay", "empty_pdf", "empty_source", "ingestion_busy", "ingestion_failed", "invalid_credits", "invalid_metadata", "invalid_page_map", "invalid_provider_result", "invalid_url", "invalid_usage", "invalid_utf8", "lease_expired", "lease_lost", "live_disabled", "members_only", "origin_denied", "preflight_timeout", "private_address", "provider_http_error", "provider_http_429", "rate_limited", "concurrency_limited", "provider_unavailable", "provider_account_unavailable", "provider_service_unavailable", "source_needs_attention", "version_taken", "redirect_limit", "redirect_mismatch", "request_timeout", "reservation_not_uncertain", "response_too_large", "rights_denied", "robots_denied", "robots_unavailable", "secret_query", "source_http_error", "source_http_5xx", "source_http_429", "source_error_page", "source_not_found", "source_too_large", "stale_source", "text_too_large", "truncated", "unregistered_url",
  // Fixed auth callback and Census transport failure codes.
  "invalid_callback", "body_size", "http_429", "json", "redirect",
  ...errorCodes, "inventory", "unknown", "sent", "acknowledged", "withdrawn", "transport", "timeout", "server", "concurrent", "rate_limit", "daily_quota", "monthly_quota", "configuration", "configuration_invalid", "payload_mismatch", "recipient", "schema", "suppressed", "budget", "intake_unreadable", "23505", "23514", "P0001", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT"]);
export const safeCode = (code: unknown): string => typeof code === "string" && (codes.has(code) || /^[0-9A-Z]{5}$/.test(code)) ? code : "unknown";
export type Location = { filename: string; lineno: number; colno: number };
export type CauseNode = { id: number; type: string; code: string; message: string; stack: Location[]; cause?: number; errors?: number[] };
export type CauseGraph = { nodes: CauseNode[]; truncated: boolean };

// Only emitted bundles: no arbitrary source filenames, function names, user paths,
// source text or URL parameters. Unknown bundle names are deliberately omitted.
export function stackLocation(filename: unknown, line: unknown, column: unknown): Location | null {
  if (typeof filename !== "string") return null;
  const clean = filename.split(/[?#]/, 1)[0];
  if (/[%\\\s]/.test(clean)) return null;
  const match = /(?:^|\/)((?:\.next\/server\/chunks\/(?:ssr\/)?)|(?:_next\/static\/chunks\/))((?:[a-f0-9-]{1,20}|[a-z0-9_-]{13,16}|\[root-of-the-server\]__[a-z0-9_-]{8,16}\._|_[a-z0-9_-]{13}\._|[a-z0-9_-]{13}\._|\[turbopack\]_runtime)\.js)$/.exec(clean);
  if (!match || !Number.isSafeInteger(line) || !Number.isSafeInteger(column) || Number(line) < 1 || Number(column) < 0) return null;
  return { filename: match[1] + match[2], lineno: Number(line), colno: Number(column) };
}

function locations(stack: unknown): Location[] {
  if (typeof stack !== "string") return [];
  return stack.slice(0, 64000).split("\n").slice(0, 65).flatMap((line) => {
    if (line.length > 1024) return [];
    // V8: at name (file:line:column); SpiderMonkey/JSC: name@file:line:column
    // and anonymous file:line:column frames. Names and message lines are discarded.
    const match = /(?:^|\(|@|\s)([^()\s]+):(\d+):(\d+)\)?$/.exec(line);
    const location = match && stackLocation(match[1], Number(match[2]), Number(match[3]));
    return location ? [location] : [];
  }).slice(0, 20);
}

export function serializeError(error: unknown): CauseGraph | null {
  try {
    const graph: CauseGraph = { nodes: [], truncated: false };
    const visited = new Map<object, number>();
    function walk(value: unknown, depth: number): number | undefined {
      if (typeof value !== "object" || value === null) return undefined;
      if (visited.has(value)) return visited.get(value);
      if (depth > 8 || graph.nodes.length >= 32) { graph.truncated = true; return undefined; }
      const err = value as Record<string, unknown>;
      const name = err.name;
      const type = typeof name === "string" && classes.has(name) ? name : "Error";
      let rawCode = err.code;
      // Better Auth APIError stores its fixed diagnostic code in body.code.
      // Ordinary exceptions never gain access to arbitrary nested properties.
      if (rawCode === undefined && type === "APIError") {
        const body = err.body;
        if (body !== null && typeof body === "object") rawCode = (body as Record<string, unknown>).code;
      }
      const code = safeCode(rawCode);
      const id = graph.nodes.length;
      visited.set(value, id);
      const node: CauseNode = { id, type, code, message: `${type}: ${code}`, stack: locations(err.stack) };
      graph.nodes.push(node);
      const cause = walk(err.cause, depth + 1);
      if (cause !== undefined) node.cause = cause;
      if (value instanceof AggregateError) {
        node.errors = [];
        // Bound enumeration as well as graph size; hostile aggregate lists cannot
        // turn a bounded diagnostic into unbounded work.
        for (const child of value.errors.slice(0, 32)) {
          const childId = walk(child, depth + 1);
          if (childId !== undefined) node.errors.push(childId);
        }
        if (value.errors.length > 32) graph.truncated = true;
      }
      return id;
    }
    if (error === null || typeof error !== "object") {
      graph.nodes.push({ id: 0, type: "Error", code: "unknown", message: "Error: unknown", stack: [] });
    } else walk(error, 1);
    return graph.nodes.length ? graph : null;
  } catch { return null; }
}

export function isExpected(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { digest?: unknown; code?: unknown; name?: unknown; body?: unknown };
  const code = e.code ?? (e.name === "APIError" && e.body !== null && typeof e.body === "object"
    ? (e.body as { code?: unknown }).code : undefined);
  return typeof e.digest === "string" && /^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(e.digest) ||
    ["validation", "not_found", "unauthenticated", "forbidden", "auth_rate", "email_rate", "listing_read_rate", "invite_rate", "comment_rate", "rate_limit", "daily_quota", "monthly_quota", "suppressed", "budget"].includes(String(code)) || e.name === "ZodError";
}
