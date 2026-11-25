import { describe, expect, it } from "vitest";
import { errorMessage } from "../../lib/errors";
import {
  lastLoginMethod,
  lastLoginMethodCookie,
  offerAfterSignIn,
  offerDue,
  passkeyAlreadyAdded,
  passkeyCancelled,
  passkeyFailure,
  passkeyOfferKey,
} from "../../lib/passkey-rules";

const dayMs = 24 * 60 * 60 * 1000;

describe("docs/specs/sign-in-and-account.md: passkey rules", () => {
  it("preserves rate and storage errors instead of calling them a failed passkey (docs/specs/ci-hardening.md RLT-30)", () => {
    expect(passkeyFailure({ code: "auth_rate", status: 429 })).toBe("auth_rate");
    expect(passkeyFailure({ code: "limit_unavailable", status: 503 })).toBe("limit_unavailable");
  });
  it("says nothing when the ceremony was cancelled or aborted", () => {
    for (const code of ["AUTH_CANCELLED", "ERROR_CEREMONY_ABORTED", "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY"]) {
      expect({ code, cancelled: passkeyCancelled({ code }) }).toEqual({ code, cancelled: true });
      expect({ code, failure: passkeyFailure({ code }) }).toEqual({ code, failure: null });
    }
  });

  it("tells a passkey the server doesn't know from any other failure", () => {
    expect(passkeyFailure({ code: "PASSKEY_NOT_FOUND", status: 401 })).toBe("passkey_unknown");
    expect(passkeyFailure({ code: "AUTHENTICATION_FAILED", status: 401 })).toBe("passkey_failed");
    expect(passkeyFailure({ code: "CHALLENGE_NOT_FOUND", status: 400 })).toBe("passkey_failed");
    expect(passkeyFailure({ status: 500 })).toBe("passkey_failed");
    expect(passkeyCancelled({ code: "PASSKEY_NOT_FOUND" })).toBe(false);
    expect(errorMessage("passkey_unknown")).toBe(
      "That passkey isn't set up for Realti here. Email yourself a sign-in link instead.",
    );
    expect(errorMessage("passkey_failed")).toBe("Your passkey didn't work. Try again, or email yourself a sign-in link.");
  });

  it("knows a passkey this device already holds", () => {
    expect(passkeyAlreadyAdded({ code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" })).toBe(true);
    expect(passkeyAlreadyAdded({ code: "ERROR_CEREMONY_ABORTED" })).toBe(false);
    expect(passkeyAlreadyAdded({ status: 500 })).toBe(false);
  });

  it("reads the last login method from the page's cookies under one name in every environment", () => {
    // lastLoginMethod sets it by its plain name; useSecureCookies prefixes only Better Auth's own
    // cookies, so production reads the same name.
    expect(lastLoginMethodCookie).toBe("better-auth.last_used_login_method");
    expect(lastLoginMethod("a=1; better-auth.last_used_login_method=email-otp; b=2")).toBe("email-otp");
    expect(lastLoginMethod("better-auth.last_used_login_method=magic-link")).toBe("magic-link");
    expect(lastLoginMethod("__Secure-better-auth.session_token=x; better-auth.last_used_login_method=passkey")).toBe(
      "passkey",
    );
    expect(lastLoginMethod("old-better-auth.last_used_login_method=email-otp")).toBeNull();
    expect(lastLoginMethod("")).toBeNull();
  });

  it("offers a passkey after an email sign-in only", () => {
    expect(offerAfterSignIn("magic-link")).toBe(true);
    expect(offerAfterSignIn("email-otp")).toBe(true);
    expect(offerAfterSignIn("passkey")).toBe(false);
    expect(offerAfterSignIn(null)).toBe(false);
  });

  it("waits 30 days after Not now, and stops once a passkey is added", () => {
    const now = Date.parse("2026-10-14T12:00:00Z");
    expect(passkeyOfferKey).toBe("realti.passkeyOffer");
    expect(offerDue(null, now)).toBe(true);
    expect(offerDue("added", now)).toBe(false);
    expect(offerDue(String(now), now)).toBe(false);
    expect(offerDue(String(now - 29 * dayMs), now)).toBe(false);
    expect(offerDue(String(now - 30 * dayMs), now)).toBe(true);
    expect(offerDue(String(now - 45 * dayMs), now)).toBe(true);
    // Anything else in storage reads as nothing stored.
    expect(offerDue("later", now)).toBe(true);
    expect(offerDue("", now)).toBe(true);
  });
});
