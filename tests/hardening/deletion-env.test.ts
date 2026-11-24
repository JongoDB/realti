import { describe, expect, it } from "vitest";
import { parseEnv } from "../../lib/env-schema";
const local = { DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:54359/fixture", AUTH_SECRET: "fixture", BETTER_AUTH_URL: "http://localhost:3339" };
describe("docs/specs/data-rights.md · deletion rollout flags", () => {
  it("defaults both flags off without requiring a new secret", () => {
    expect(parseEnv(local)).toMatchObject({ TRUST_DELETION_ENABLED: false, TRUST_CLEANUP_ENABLED: false });
    expect(parseEnv(local).CRON_SECRET).toBeUndefined();
    expect(parseEnv({ ...local, TRUST_DELETION_ENABLED: "true" })).toMatchObject({ TRUST_DELETION_ENABLED: true, TRUST_CLEANUP_ENABLED: false });
  });
  for (const flag of ["TRUST_DELETION_ENABLED", "TRUST_CLEANUP_ENABLED"] as const) {
    it.each(["", "1", "yes", "TRUE", " false "])(`${flag} rejects malformed values (%#)`, value => {
      expect(() => parseEnv({ ...local, [flag]: value })).toThrow(flag);
    });
    it(`${flag} accepts explicit false`, () => expect(parseEnv({ ...local, [flag]: "false" })[flag]).toBe(false));
  }
  it.each([undefined, "", "   "])("cleanup requires a nonempty secret (%#)", secret => {
    expect(() => parseEnv({ ...local, TRUST_CLEANUP_ENABLED: "true", CRON_SECRET: secret })).toThrow("CRON_SECRET");
  });
  it("cleanup accepts a secret and does not enable scheduling", () => {
    expect(parseEnv({ ...local, TRUST_CLEANUP_ENABLED: "true", CRON_SECRET: "fixture-secret" })).toMatchObject({ TRUST_CLEANUP_ENABLED: true, TRUST_DELETION_ENABLED: false });
  });
});
