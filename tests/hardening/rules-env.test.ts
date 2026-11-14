import { describe, expect, it } from "vitest";
import { parseEnv, requiredEnvNames } from "../../lib/env-schema";

const core = { DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/fixture", AUTH_SECRET: "short", BETTER_AUTH_URL: "http://localhost:3000" };
const canonical = "aabbccdd-1122-4334-8abc-aabbccddeeff";

describe("docs/specs/ci-hardening.md · RLT-28 optional private RULES search", () => {
  it.each([
    { label: "unset", value: undefined }, { label: "empty", value: "" }, { label: "blank", value: " \t " },
  ])("$label leaves private use off without becoming required", ({ value }) => {
    expect(parseEnv({ ...core, RULES_PRIVATE_USE_SEARCH_ID: value }).RULES_PRIVATE_USE_SEARCH_ID).toBeUndefined();
    expect(requiredEnvNames).not.toContain("RULES_PRIVATE_USE_SEARCH_ID");
  });

  it.each([canonical, canonical.toUpperCase(), ` \t${canonical.toUpperCase()}\n `])("normalizes UUID case and surrounding whitespace (%#)", value => {
    expect(parseEnv({ ...core, RULES_PRIVATE_USE_SEARCH_ID: value }).RULES_PRIVATE_USE_SEARCH_ID).toBe(canonical);
  });

  it("rejects a malformed provided scope without exposing it", () => {
    let error: unknown;
    try { parseEnv({ ...core, RULES_PRIVATE_USE_SEARCH_ID: "private-rules-scope-canary" }); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain("RULES_PRIVATE_USE_SEARCH_ID");
    expect(String(error)).toContain("UUID");
    expect(String(error)).not.toContain("private-rules-scope-canary");
    expect(error).not.toHaveProperty("cause");
    expect(error).not.toHaveProperty("issues");
  });
});
