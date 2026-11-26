import { describe, expect, it } from "vitest";
import { parseEnv, requiredEnvNames } from "../../lib/env-schema";

const core = { DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/fixture", AUTH_SECRET: "short", BETTER_AUTH_URL: "http://localhost:3000" };

describe("docs/specs/ci-hardening.md · RLT-32 provenance rollout flag", () => {
  it("defaults off without requiring another environment value", () => {
    expect(parseEnv(core).LISTING_PROVENANCE_ENABLED).toBe(false);
    expect(requiredEnvNames).not.toContain("LISTING_PROVENANCE_ENABLED");
  });

  it.each([["true", true], ["false", false]] as const)("accepts exact %s", (input, output) => {
    expect(parseEnv({ ...core, LISTING_PROVENANCE_ENABLED: input }).LISTING_PROVENANCE_ENABLED).toBe(output);
  });

  it.each(["", "TRUE", "False", "1", "0", "on", " true", "false\n", "private-flag-canary"])("rejects any other provided spelling (%#)", input => {
    let caught: unknown;
    try { parseEnv({ ...core, LISTING_PROVENANCE_ENABLED: input }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(Error);
    expect(String(caught)).toContain("LISTING_PROVENANCE_ENABLED");
    expect(String(caught)).not.toContain("private-flag-canary");
    expect(caught).not.toHaveProperty("cause");
    expect(caught).not.toHaveProperty("issues");
  });
});
