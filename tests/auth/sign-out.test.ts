import { describe, expect, it } from "vitest";
import { signOutAction } from "../../app/actions/session";
import { getSession, sessionCookieName } from "../../lib/auth";
import { resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { deletedTestCookies } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

describe("docs/specs/ui-overhaul.md", () => {
  it("ends the session, deletes its cookie, and goes to sign in", async () => {
    const { mailer } = await resetApp();
    await signIn("buyer@example.com", mailer);
    deletedTestCookies.length = 0;

    expect(await redirectPath(() => signOutAction())).toBe("/login");
    expect(await getSession()).toBeNull();
    // Deleting a cookie in a server action also makes Next drop its client router cache, so
    // Back can't show the signed-in pages again. Tests run outside production: no __Secure-.
    expect(sessionCookieName).toBe("better-auth.session_token");
    expect(deletedTestCookies).toEqual([{ name: sessionCookieName, path: "/", secure: false }]);
  });
});
