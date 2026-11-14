import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mailKeyring } from "../../lib/email/keys";

describe("docs/specs/notifications.md", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["MAIL_HASH_KEY", "MAIL_UNSUBSCRIBE_KEY"] as const)("rejects the copied %s example until its placeholder is replaced", name => {
    const example = readFileSync(".env.example", "utf8");
    const value = example.match(new RegExp(`^${name}='([^']+)'$`, "m"))?.[1];
    expect(value).toBeDefined();
    expect(JSON.parse(value!)).toMatchObject({ active: "v1", keys: { v1: expect.any(String) } });
    vi.stubEnv(name, value!);
    expect(() => mailKeyring(name)).toThrow(`${name} is missing or invalid`);
  });
});
