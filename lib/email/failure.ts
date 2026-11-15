export type MailFailureCode = "transport" | "timeout" | "server" | "concurrent" | "rate_limit" | "daily_quota" | "monthly_quota" | "configuration" | "payload_mismatch" | "recipient" | "schema" | "suppressed" | "budget";
export class MailFailure extends Error {
  constructor(readonly code: MailFailureCode, readonly retryAfterMs: number | null = null, readonly source: "local" | "provider" | "transport" = "local", options?: ErrorOptions) {
    super(code, options); this.name = "MailFailure";
  }
  get retryable() { return ["transport", "timeout", "server", "concurrent", "rate_limit"].includes(this.code); }
  get uncertain() { return ["transport", "timeout", "server", "concurrent"].includes(this.code); }
}
export function safeMailFailure(error: unknown) {
  return error instanceof MailFailure ? error : new MailFailure("transport", null, "transport", { cause: error });
}
export function providerFailure(name: string, status: number | null, retryAfter: string | null): MailFailure {
  const codes: Record<string, MailFailureCode> = {
    daily_quota_exceeded: "daily_quota", monthly_quota_exceeded: "monthly_quota",
    concurrent_idempotent_requests: "concurrent", rate_limit_exceeded: "rate_limit",
    invalid_idempotent_request: "payload_mismatch", invalid_api_key: "configuration",
    missing_api_key: "configuration", restricted_api_key: "configuration", invalid_from_address: "configuration",
    validation_error: "schema", invalid_parameter: "schema", missing_required_field: "schema",
  };
  const seconds = retryAfter && /^\d+(\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000 : retryAfter ? Date.parse(retryAfter) - Date.now() : NaN;
  const transportFailure = name === "application_error" && status === null;
  return new MailFailure(transportFailure ? "transport" : codes[name] ?? (status && status >= 500 ? "server" : status === 401 || status === 403 ? "configuration" : status === 429 ? "rate_limit" : "recipient"), Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : null, status === null ? "transport" : "provider");
}
