import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { requestMagicLink } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { emailDispatches } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

const origin = "http://localhost:3000";

async function dispatchCount(email: string) {
  const rows = await getDb()
    .select()
    .from(emailDispatches)
    .where(eq(emailDispatches.email, email));
  return rows.length;
}

describe("docs/specs/shared-search.md", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("refuses the sixth magic link with email_rate (docs/specs/ci-hardening.md RLT-30)", async () => {
    const { mailer } = await resetApp();
    const email = "buyer@example.com";
    for (let n = 0; n < 5; n += 1) {
      const result = await requestMagicLink({ email, origin, callbackUrl: "/" });
      expect(result).toEqual({ ok: true, code: "check_email" });
    }
    expect(mailer.sent).toHaveLength(5);
    expect(await dispatchCount(email)).toBe(5);

    const sixth = await requestMagicLink({ email, origin, callbackUrl: "/" });
    expect(sixth).toMatchObject({ ok: false, code: "email_rate", retryAfter: expect.any(Number) });
    expect(mailer.sent).toHaveLength(5);
    expect(await dispatchCount(email)).toBe(5);
  });

  it("suppresses a sixth overlapping magic link in an hour", async () => {
    const { mailer } = await resetApp();
    const email = "race@example.com";
    const results = await Promise.all(
      Array.from({ length: 6 }, () => requestMagicLink({ email, origin, callbackUrl: "/" })),
    );
    expect(results.filter(result => result.ok)).toHaveLength(5);
    expect(results.filter(result => !result.ok)).toEqual([{ ok: false, code: "email_rate", retryAfter: expect.any(Number) }]);
    expect(mailer.sent).toHaveLength(5);
    expect(await dispatchCount(email)).toBe(5);
  });

  it("inserts no email_dispatches row when the allowlist suppresses a stranger, and says no_access", async () => {
    const { mailer } = await resetApp();
    process.env.SIGNUP_ALLOWLIST = "buyer@example.com";
    const member = await insertUser("member@example.com");
    const created = await createSearch(member.id, "Member search");
    expect(created.ok).toBe(true);

    const memberLink = await requestMagicLink({
      email: "member@example.com",
      origin,
      callbackUrl: "/",
    });
    expect(memberLink).toEqual({ ok: true, code: "check_email" });
    expect(mailer.sent.map((message) => message.to)).toContain("member@example.com");
    expect(await dispatchCount("member@example.com")).toBe(1);

    const blocked = await requestMagicLink({
      email: "Stranger@Example.com",
      origin,
      callbackUrl: "/",
    });
    // docs/specs/sign-in-and-account.md § Sign in: a stranger hears no_access instead of check_email.
    expect(blocked).toEqual({ ok: false, code: "no_access" });
    expect(mailer.sent.map((message) => message.to)).not.toContain("stranger@example.com");
    expect(await dispatchCount("stranger@example.com")).toBe(0);

    const allowed = await requestMagicLink({
      email: "buyer@example.com",
      origin,
      callbackUrl: "/",
    });
    expect(allowed).toEqual({ ok: true, code: "check_email" });
    expect(mailer.sent.map((message) => message.to)).toEqual([
      "member@example.com",
      "buyer@example.com",
    ]);
    expect(await dispatchCount("buyer@example.com")).toBe(1);
  });

  it("inserts no email_dispatches row when the mailer throws", async () => {
    const { mailer } = await resetApp();
    mailer.failNext = true;
    const result = await requestMagicLink({
      email: "buyer@example.com",
      origin,
      callbackUrl: "/",
    });
    expect(result).toEqual({ ok: true, code: "check_email" });
    expect(mailer.sent).toHaveLength(0);
    expect(await dispatchCount("buyer@example.com")).toBe(0);
  });
});
