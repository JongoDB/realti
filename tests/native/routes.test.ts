import { beforeEach, describe, expect, it } from "vitest";
import { GET as handoff, POST as generate } from "../../app/api/native/handoff/route";
import { POST as email } from "../../app/api/native/sign-in/email/route";
import { GET as linkError } from "../../app/api/native/sign-in/link-error/route";
import { resetApp } from "../helpers/db";

describe("docs/specs/native-apps.md", () => {
  beforeEach(async () => { await resetApp(); });
  for (const [name, method, handler] of [["handoff", "GET", handoff], ["handoff", "POST", generate], ["sign-in/email", "POST", email]] as const) {
    it(`${method} /api/native/${name} requires X-Realti-App and refuses every Origin`, async () => {
      const cases: HeadersInit[] = [{}, { "X-Realti-App": "" }, { "X-Realti-App": "0.2.0/1", Origin: "http://localhost:3000" }, { "X-Realti-App": "0.2.0/1", Origin: "null" }, { "X-Realti-App": "0.2.0/1", Origin: "" }];
      for (const headers of cases) {
        const response = await handler(new Request(`http://localhost:3000/api/native/${name}`, { method, headers }));
        expect(response.status).toBe(403);
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
        expect(response.headers.get("cache-control")).toBe("no-store");
      }
    });
  }
  it("link-error is a read-only redirect destination, returning JSON without native headers", async () => {
    const response = await linkError(new Request("http://localhost:3000/api/native/sign-in/link-error?error=INVALID_TOKEN"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: false, code: "INVALID_TOKEN" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("link-error returns only known codes and never attacker-chosen text", async () => {
    for (const code of ["code_invalid", "code_expired", "INVALID_TOKEN", "EXPIRED_TOKEN"]) {
      const response = await linkError(new Request(`http://localhost:3000/api/native/sign-in/link-error?${new URLSearchParams({ error: code })}`));
      expect(await response.json()).toEqual({ ok: false, code });
    }
    for (const code of ["", "An attacker chose this text", "<script>alert(1)</script>"]) {
      const response = await linkError(new Request(`http://localhost:3000/api/native/sign-in/link-error?${new URLSearchParams({ error: code })}`));
      expect(await response.json()).toEqual({ ok: false, code: "unknown" });
    }
    expect(await (await linkError(new Request("http://localhost:3000/api/native/sign-in/link-error"))).json()).toEqual({ ok: false, code: "unknown" });
  });

});
