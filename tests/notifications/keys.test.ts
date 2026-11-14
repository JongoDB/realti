import { afterEach, describe, expect, it, vi } from "vitest";
import { mailKeyring, parseMailKeyring } from "../../lib/email/keys";
import { signUnsubscribe, verifyUnsubscribe } from "../../lib/notifications/unsubscribe";

const hashSecret = "synthetic-recipient-hash-secret-0123456789";
const unsubscribeSecret = "synthetic-unsubscribe-secret-0123456789";
const rotatedSecret = "synthetic-rotated-unsubscribe-secret-0123456789";
const hashRaw = JSON.stringify({ active: "h1", keys: { h1: hashSecret } });
const unsubscribeRaw = JSON.stringify({ active: "u1", keys: { u1: unsubscribeSecret } });

describe("docs/specs/notifications.md", () => {
  afterEach(() => vi.unstubAllEnvs());

  describe.each(["MAIL_HASH_KEY", "MAIL_UNSUBSCRIBE_KEY"] as const)("%s validation", name => {
    it.each([
      "REPLACE_WITH_INDEPENDENT_HASH_SECRET_AT_LEAST_32_CHARACTERS",
      "synthetic-secret-with-ExAmPlE-0123456789",
      "synthetic-secret-with-ChAnGeMe-0123456789",
      "synthetic-secret-with-PlAcEhOlDeR-0123456789",
    ])("rejects placeholder material %s even when long enough", secret => {
      vi.stubEnv(name, JSON.stringify({ active: "v1", keys: { v1: secret } }));
      expect(() => mailKeyring(name)).toThrow(`${name} is missing or invalid`);
    });

    it("rejects placeholder material in a retained key", () => {
      vi.stubEnv(name, JSON.stringify({ active: "v2", keys: { v1: "replace".repeat(8), v2: rotatedSecret } }));
      expect(() => mailKeyring(name)).toThrow(`${name} is missing or invalid`);
    });
  });

  it.each([
    { label: "identical rings", hash: hashRaw, unsubscribe: hashRaw },
    { label: "different versions", hash: hashRaw, unsubscribe: JSON.stringify({ active: "u9", keys: { u9: hashSecret } }) },
    { label: "different JSON ordering", hash: hashRaw, unsubscribe: JSON.stringify({ keys: { h1: hashSecret }, active: "h1" }) },
    {
      label: "retained unsubscribe version",
      hash: hashRaw,
      unsubscribe: JSON.stringify({ active: "u2", keys: { u2: unsubscribeSecret, u0: hashSecret } }),
    },
    {
      label: "retained hash version",
      hash: JSON.stringify({ active: "h2", keys: { h0: unsubscribeSecret, h2: hashSecret } }),
      unsubscribe: unsubscribeRaw,
    },
  ])("rejects shared secret material with $label", ({ hash, unsubscribe }) => {
    vi.stubEnv("MAIL_HASH_KEY", hash);
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", unsubscribe);
    expect(() => mailKeyring("MAIL_UNSUBSCRIBE_KEY")).toThrow("MAIL_UNSUBSCRIBE_KEY is missing or invalid");
    expect(() => mailKeyring("MAIL_HASH_KEY")).not.toThrow();
  });

  it("accepts independent rotation rings using the same version names", () => {
    vi.stubEnv("MAIL_HASH_KEY", JSON.stringify({ active: "v2", keys: { v1: hashSecret, v2: "synthetic-rotated-hash-secret-0123456789" } }));
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ keys: { v2: rotatedSecret, v1: unsubscribeSecret }, active: "v2" }));
    expect(mailKeyring("MAIL_HASH_KEY").active).toBe("v2");
    expect(mailKeyring("MAIL_UNSUBSCRIBE_KEY")).toEqual({ active: "v2", keys: { v1: unsubscribeSecret, v2: rotatedSecret } });
  });

  it.each([
    undefined,
    "",
    "changed independently",
    JSON.stringify({ active: "missing", keys: { h1: hashSecret } }),
    JSON.stringify({ active: "h1", keys: { h1: "REPLACE_WITH_INDEPENDENT_HASH_SECRET_AT_LEAST_32_CHARACTERS" } }),
  ])("preserves unsubscribe verification and rotation with missing/invalid hash ring %s", rawHash => {
    vi.stubEnv("MAIL_HASH_KEY", hashRaw);
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", unsubscribeRaw);
    const issuedAt = new Date("2026-11-12T12:00:00Z");
    const grant = { preferenceId: "00000000-0000-4000-8000-000000000001", kinds: "both" as const, issuedAt };
    const token = signUnsubscribe(grant);
    vi.stubEnv("MAIL_HASH_KEY", rawHash);
    expect(verifyUnsubscribe(token, issuedAt)).toMatchObject(grant);
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", JSON.stringify({ active: "u2", keys: { u1: unsubscribeSecret, u2: rotatedSecret } }));
    expect(verifyUnsubscribe(token, issuedAt)).toMatchObject(grant);
    expect(verifyUnsubscribe(signUnsubscribe(grant), issuedAt)).toMatchObject({ ...grant, version: "u2" });
  });

  it("parses explicit raw values independently of ambient environment values", () => {
    vi.stubEnv("MAIL_HASH_KEY", unsubscribeRaw);
    vi.stubEnv("MAIL_UNSUBSCRIBE_KEY", "invalid ambient configuration");
    expect(parseMailKeyring("MAIL_UNSUBSCRIBE_KEY", unsubscribeRaw, hashRaw)).toEqual({ active: "u1", keys: { u1: unsubscribeSecret } });
    expect(parseMailKeyring("MAIL_HASH_KEY", hashRaw)).toEqual({ active: "h1", keys: { h1: hashSecret } });
    expect(parseMailKeyring("MAIL_UNSUBSCRIBE_KEY", unsubscribeRaw)).toEqual({ active: "u1", keys: { u1: unsubscribeSecret } });
  });

  it("rejects reuse from explicit raw values despite independent ambient configuration", () => {
    vi.stubEnv("MAIL_HASH_KEY", hashRaw);
    expect(() => parseMailKeyring("MAIL_UNSUBSCRIBE_KEY", unsubscribeRaw, unsubscribeRaw)).toThrow("MAIL_UNSUBSCRIBE_KEY is missing or invalid");
  });

  it.each([
    undefined, "", "null", "[]", "{}",
    JSON.stringify({ active: "absent", keys: { v1: hashSecret } }),
    JSON.stringify({ active: "invalid version", keys: { "invalid version": hashSecret } }),
    JSON.stringify({ active: "v1", keys: { v1: "short" } }),
    JSON.stringify({ active: "v1", keys: { v1: 123 } }),
    JSON.stringify({ active: "v1", keys: { v1: hashSecret, "invalid version": hashSecret } }),
    JSON.stringify({ active: "v1", keys: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`v${i}`, hashSecret])) }),
  ])("rejects malformed raw keyring %s with a fixed error", raw => {
    expect(() => parseMailKeyring("MAIL_HASH_KEY", raw)).toThrow("MAIL_HASH_KEY is missing or invalid");
  });
});
