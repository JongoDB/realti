import { describe, expect, it } from "vitest";
import { errorCodes, errorMessage, fallbackErrorMessage } from "../../lib/errors";

describe("docs/specs/ui-overhaul.md", () => {
  it("gives every command code a plain sentence instead of the code", () => {
    for (const code of errorCodes) {
      const message = errorMessage(code);
      expect(message, code).not.toBe(fallbackErrorMessage);
      expect(message, code).not.toContain(code);
      expect(message, code).not.toContain("_");
      expect(message.endsWith("."), code).toBe(true);
      expect(message, code).not.toMatch(/sorry|oops/i);
    }
  });

  it("falls back to a generic sentence for unknown or missing codes", () => {
    expect(errorMessage("not_a_real_code")).toBe(fallbackErrorMessage);
    expect(errorMessage("")).toBe(fallbackErrorMessage);
    expect(errorMessage(null)).toBe(fallbackErrorMessage);
    expect(errorMessage(undefined)).toBe(fallbackErrorMessage);
  });
});
