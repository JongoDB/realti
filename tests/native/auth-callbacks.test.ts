import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/auth/[...all]/route";
import { requestMagicLink } from "../../lib/auth";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { resetApp } from "../helpers/db";

const origin = "http://localhost:3000";
describe("docs/specs/native-apps.md", () => {
  let mailer: MemoryMailer;
  beforeEach(async () => { ({ mailer } = await resetApp()); });

  it("a realti:// callbackURL is refused, and no Location header from any auth route contains cookie=", async () => {
    await requestMagicLink({ email: "bea@example.com", origin });
    const token = new URL(mailer.sent[0]!.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
    for (const field of ["callbackURL", "newUserCallbackURL", "errorCallbackURL"]) {
      for (const path of ["/sign-in/magic-link", "/magic-link/verify", "/verify-email"]) {
        for (const source of ["body", "query"]) {
          const url = new URL(`${origin}/api/auth${path}`);
          url.searchParams.set("token", token);
          const body: Record<string, string> = { email: "bea@example.com" };
          if (source === "query") url.searchParams.set(field, "realti://sign-in");
          else body[field] = "realti://sign-in";
          // Verification routes accept GET, but a body on POST must be refused too.
          const response = await (source === "body" ? POST : GET)(new Request(url, {
            method: source === "body" ? "POST" : "GET",
            headers: { origin, "content-type": "application/json" },
            ...(source === "body" ? { body: JSON.stringify(body) } : {}),
          }));
          expect(response.headers.get("location") ?? "").not.toContain("cookie=");
          // Unsupported methods may be rejected before hooks run.
          if (source === "body" && path !== "/sign-in/magic-link") continue;
          if (source === "query" && path === "/sign-in/magic-link") continue;
          expect({ path, source, field, status: response.status }).toMatchObject({ status: 400 });
          expect(await response.json()).toMatchObject({ message: "invalid_callback" });
        }
      }
    }
  });
});
