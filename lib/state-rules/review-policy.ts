// Operational work does not assert a content conflict. Substantive checker
// mismatch/insufficient_evidence items retain their independent-pass gate.
export const operationalReviewCauses = [
  "timeout", "input_bound", "input_too_large", "budget_exhausted", "provider_denied",
  "provider_unavailable", "disabled", "invalid_input", "invalid_output", "refusal",
  "max_tokens", "incomplete", "privacy_evidence", "lease_expired", "ambiguous_quote", "version_taken",
] as const;
export function isOperationalReviewCause(cause: string) {
  return (operationalReviewCauses as readonly string[]).includes(cause);
}
