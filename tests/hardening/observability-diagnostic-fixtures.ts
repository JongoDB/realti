// Fixed production diagnostics audited against origin/main 38f1c93. No household text.
export const legacyMessages = [
  [
    "auth.code_failed",
    "confirm code failed"
  ],
  [
    "auth.code_failed",
    "invite sign-in code failed"
  ],
  [
    "auth.code_failed",
    "sign-in code failed"
  ],
  [
    "auth.signup_blocked",
    "signup blocked by allowlist"
  ],
  [
    "authz.denied",
    "membership denied"
  ],
  [
    "authz.denied",
    "collaboration denied"
  ],
  [
    "authz.denied",
    "offer denied"
  ],
  [
    "authz.repair_deferred",
    "deal revocation repair deferred"
  ],
  [
    "email.failed",
    "magic link email failed"
  ],
  [
    "email.failed",
    "invite email failed"
  ],
  [
    "email.failed",
    "offer email failed"
  ],
  [
    "blob.failed",
    "photo configuration invalid"
  ],
  [
    "home.updated",
    "listing photos stored"
  ],
  [
    "plan.failed",
    "plan generation failed"
  ],
  [
    "plan.failed",
    "plan intake save failed"
  ],
  [
    "plan.failed",
    "step command failed"
  ],
  [
    "plan.failed",
    "saved intake unreadable"
  ],
  [
    "rules.source_registered",
    "Public rule source registered"
  ],
  [
    "rules.ingested",
    "Rule source checked"
  ],
  [
    "rules.ingestion_postponed",
    "Rule source check postponed"
  ],
  [
    "rules.ingestion_failed",
    "Rule source check failed"
  ],
  [
    "offer.sent",
    "sent"
  ],
  [
    "offer.acknowledged",
    "acknowledged"
  ],
  [
    "offer.withdrawn",
    "withdrawn"
  ],
  [
    "step.edited",
    "step command recorded"
  ],
  [
    "step.assignment_changed",
    "step command recorded"
  ],
  [
    "step.date_changed",
    "step command recorded"
  ],
  [
    "step.completed",
    "step command recorded"
  ],
  [
    "step.started",
    "step command recorded"
  ],
  [
    "step.reset",
    "step command recorded"
  ],
  [
    "step.reopened",
    "step command recorded"
  ]
] as const;
export const ingestionCodes = [
  "provider_account_unavailable",
  "provider_service_unavailable",
  "source_needs_attention",
  "version_taken",
  "source_http_5xx",
  "source_http_429",
  "source_error_page",
  "provider_http_429",
  "rate_limited",
  "concurrency_limited",
  "already_attempted",
  "billing_cooldown",
  "billing_or_job_pending",
  "billing_settled",
  "blocked_content",
  "budget_exhausted",
  "content_type",
  "crawl_delay",
  "empty_pdf",
  "empty_source",
  "ingestion_busy",
  "ingestion_failed",
  "invalid_credits",
  "invalid_metadata",
  "invalid_page_map",
  "invalid_provider_result",
  "invalid_url",
  "invalid_usage",
  "invalid_utf8",
  "lease_expired",
  "lease_lost",
  "live_disabled",
  "members_only",
  "origin_denied",
  "preflight_timeout",
  "private_address",
  "provider_http_error",
  "provider_unavailable",
  "redirect_limit",
  "redirect_mismatch",
  "request_timeout",
  "reservation_not_uncertain",
  "response_too_large",
  "rights_denied",
  "robots_denied",
  "robots_unavailable",
  "secret_query",
  "source_http_error",
  "source_not_found",
  "source_too_large",
  "stale_source",
  "text_too_large",
  "truncated",
  "unregistered_url"
] as const;
