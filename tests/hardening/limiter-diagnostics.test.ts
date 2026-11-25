import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { errorMessage } from "../../lib/errors";
import { buildErrorEvent } from "../../lib/observability/sentry";
import { isExpected, serializeError } from "../../lib/observability/serialize";

describe("docs/specs/ci-hardening.md · RLT-30 limit feedback and diagnostics", () => {
  it.each(["auth_rate", "email_rate", "listing_read_rate"])("does not report an expected Better Auth %s refusal", code => {
    const error = new APIError("TOO_MANY_REQUESTS", { code, message: "PRIVATE_EMAIL_IP_TOKEN" });
    expect(isExpected(error)).toBe(true);
    expect(buildErrorEvent(error)).toBeNull();
    expect(serializeError(error)?.nodes[0].code).toBe(code);
  });
  it("keeps storage failure diagnosable without private details", () => {
    const error = Object.assign(new Error("PRIVATE_EMAIL_IP_TOKEN"), { code: "limit_unavailable" });
    expect(isExpected(error)).toBe(false);
    const event = buildErrorEvent(error);
    expect(event).not.toBeNull();
    expect(JSON.stringify(event)).toContain("limit_unavailable");
    expect(JSON.stringify(event)).not.toContain("PRIVATE_EMAIL_IP_TOKEN");
  });
  it("uses ceiling minutes, at least one, for stable limit codes", () => {
    expect(errorMessage("auth_rate", 61)).toBe("Too many sign-in attempts. Try again in 2 minutes.");
    expect(errorMessage("auth_rate", 1)).toBe("Too many sign-in attempts. Try again in 1 minute.");
    expect(errorMessage("email_rate", 0)).toBe("You’ve requested five sign-in emails in an hour. Use the latest email or try again in 1 minute.");
    expect(errorMessage("listing_read_rate", 1)).toBe("You’ve reached your listing-read limit. Try again in 1 minute, or add the home’s facts yourself.");
    expect(errorMessage("limit_unavailable")).toBe("We couldn’t check the limit. Try again in a few minutes.");
  });
});
