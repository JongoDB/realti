// Caps the command layer enforces. This module imports nothing, so client code such as
// lib/errors.ts can quote the caps without pulling in sharp or the database.
// lib/photos/complete.ts and lib/homes/commands.ts enforce them and re-export them.

export const maxPhotoBytes = 4_000_000;

export const homeCap = 200;

// docs/specs/ci-hardening.md · RLT-30. Windows and retry values use seconds.
export const authHttpLimit = { max: 100, window: 60 } as const;
export const magicLinkRequestLimit = { max: 10, window: 3600 } as const;
export const magicLinkVerifyLimit = { max: 20, window: 600 } as const;
export const signInCodeRequestLimit = { max: 10, window: 600 } as const;
export const listingReadLimits = [{ max: 30, window: 3600 }, { max: 100, window: 86400 }] as const;

// Public rule-source ingestion; source bytes are checked from response headers.
export const ruleSourceMaxBytes = 20_000_000;
export const ruleTextMaxBytes = 1_000_000;
export const rulePdfMaxPages = 50;
export const ruleMaxRedirects = 3;
export const ruleRobotsMaxBytes = 512_000;
export const ruleRequestTimeoutMs = 30_000;

// docs/specs/state-rules.md · RLT-38. Output includes ALL billed thinking.
export const ruleDraftInputTokens = 8_000;
export const ruleCheckInputTokens = 8_000;
export const ruleAIOutputTokens = 8_192;
export const ruleAIRequestTimeoutMs = 150_000;
export const ruleAIMaxAttempts = 3;
export const ruleDraftReservedCostMicros = 97_920;
export const ruleCheckReservedCostMicros = 195_840;

// Suggest a correction: per account, per UTC day, persisted in rule_corrections (docs/specs/state-rules.md, RLT-40).
export const correctionCap = { perDay: 10 } as const;
