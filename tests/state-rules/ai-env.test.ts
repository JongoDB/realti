import { describe, expect, it } from "vitest";
import { parseEnv } from "../../lib/env-schema";
import { ruleAIAvailability, usdToMicros } from "../../lib/state-rules/providers/ai-gateway";

const base = { DATABASE_URL: "postgres://test:test@127.0.0.1:55099/fixture", AUTH_SECRET: "synthetic", BETTER_AUTH_URL: "http://127.0.0.1:3341" };
describe("docs/specs/state-rules.md: AI configuration is exact and defaults off", () => {
  it("exposes off flags and zero allowances without validating raw existing admin email", () => {
    const config = parseEnv({ ...base, RULES_ADMIN_EMAIL: "invalid-existing-value" });
    expect(config).toMatchObject({ RULES_LIVE_ENABLED: false, RULES_AI_RETENTION_VERIFIED: false, RULES_AI_INITIAL_BUDGET_USD: "0", RULES_AI_MONTHLY_BUDGET_USD: "0" });
  });
  it("rejects malformed AI paths, booleans and non-exact dollar amounts", () => {
    for (const [key, values] of Object.entries({ RULES_AI_RETENTION_PATH: ["other", ""], RULES_LIVE_ENABLED: ["1", "TRUE"], RULES_AI_RETENTION_VERIFIED: ["yes"], RULES_AI_INITIAL_BUDGET_USD: ["-1", "1e2", "0.0000001", "NaN", "9007199255"], RULES_AI_MONTHLY_BUDGET_USD: [" 20", "20 ", "Infinity"] })) {
      for (const value of values) expect(() => parseEnv({ ...base, [key]: value })).toThrow(key);
    }
  });
  it("converts decimal USD to safe integer micros without floating arithmetic", () => {
    expect(usdToMicros("0.000001")).toBe(1);
    expect(usdToMicros("150.000001")).toBe(150000001);
    expect(usdToMicros("0.097920")).toBe(97920);
    expect(usdToMicros("9007199254.740991")).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => usdToMicros("9007199254.740992")).toThrow();
  });
  it("disables unmapped Gateway evidence even with every live interlock and both allowances open", () => {
    const env = { RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "gateway_zdr", RULES_AI_RETENTION_VERIFIED: "true", AI_GATEWAY_API_KEY: "synthetic", RULES_AI_INITIAL_BUDGET_USD: "150", RULES_AI_MONTHLY_BUDGET_USD: "20" };
    for (const allowance of ["initial", "monthly"] as const) expect(ruleAIAvailability(env, allowance)).toMatchObject({ enabled: false, disabledReasons: ["evidence_mapping_unverified"] });
  });
  it("requires each interlock and the matching allowance for the verified direct alternative", () => {
    const env = { RULES_LIVE_ENABLED: "true", RULES_AI_RETENTION_PATH: "anthropic_zdr", RULES_AI_RETENTION_VERIFIED: "true", ANTHROPIC_API_KEY: "synthetic", RULES_AI_INITIAL_BUDGET_USD: "150" };
    expect(ruleAIAvailability(env, "initial")).toMatchObject({ enabled: true, budgetMicros: 150000000, disabledReasons: [] });
    expect(ruleAIAvailability(env, "monthly").enabled).toBe(false);
    for (const key of Object.keys(env)) {
      const missing: Record<string, string> = { ...env }; delete missing[key];
      expect(ruleAIAvailability(missing, "initial").enabled).toBe(false);
    }
  });
});
