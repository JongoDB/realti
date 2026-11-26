import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { apiFailureSchema } from "../../lib/api/v1/common";
import { apiRoute } from "../../lib/api/v1/transport";
import { dataRightsCopy } from "../../lib/copy/data-rights";
import { getDb } from "../../lib/db/client";
import { session } from "../../lib/db/schema";
import { errorMessage, isErrorCode, type ErrorCode } from "../../lib/errors";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { normalizeRoute } from "../../lib/observability/routes";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";
import { testRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const deletionFailures = [
  ["reauth_required", 401], ["confirmation_mismatch", 400],
  ["deletion_disabled", 409], ["undone", 409], ["deletion_too_late", 409],
] as const;
const searchRoutes = [
  ["/api/v1/searches", "/api/v1/searches"],
  ["/api/v1/searches/PRIVATE_SEARCH_ID", "/api/v1/searches/[searchId]"],
  ["/api/v1/searches/PRIVATE_SEARCH_ID/leave", "/api/v1/searches/[searchId]/leave"],
  ["/api/v1/searches/PRIVATE_SEARCH_ID/deletion", "/api/v1/searches/[searchId]/deletion"],
] as const;

describe("docs/specs/native-apps.md · RLT-170 trusted session context and search transport", () => {
  let cookie: string, userId: string;
  let mailer: MemoryMailer;
  beforeEach(async () => {
    ({ mailer } = await resetApp());
    const actor = await signIn("search-transport@example.com", mailer);
    userId = actor.userId;
    cookie = testRequestHeaders.current.get("cookie")!;
  });

  function request() {
    return new Request("http://localhost:3000/api/v1/searches", {
      headers: { cookie, "X-Realti-App": "0.2.0/1" },
    });
  }

  it("passes only the same Request-cookie session's creation time alongside its actor, without exposing context on the wire", async () => {
    const createdAt = new Date(Date.now() - 30 * 60 * 60 * 1000);
    await getDb().update(session).set({ createdAt }).where(eq(session.userId, userId));
    // A newer ambient session must not make this Request's old session fresh.
    await signIn("search-ambient@example.com", mailer);
    const headers = new Headers(request().headers);
    headers.set("X-Realti-Session-Created-At", new Date().toISOString());
    let observed: unknown;
    const response = await apiRoute(new Request(request(), { headers }), (actor, context) => {
      observed = context;
      return { ok: true, actor };
    });
    expect(response.status).toBe(200);
    expect(observed).toEqual({ sessionCreatedAt: createdAt });
    expect(await response.json()).toEqual({ ok: true, data: { actor: userId } });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each(deletionFailures)("maps %s to %i with a fixed shared message and no command metadata", async (code, status) => {
    const response = await apiRoute(request(), () => ({
      ok: false, code, ...(code === "confirmation_mismatch" ? { field: "confirmation" } : {}),
      requestId: "PRIVATE_REQUEST_ID", confirmation: "PRIVATE_CONFIRMATION", retryAfter: 9,
    }));
    const expected = { ok: false, code, ...(code === "confirmation_mismatch" ? { field: "confirmation" } : {}) };
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(expected);
    expect(apiFailureSchema.parse(expected)).toEqual(expected);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("Retry-After")).toBe(false);
    expect(isErrorCode(code)).toBe(true);
    expect(errorMessage(code)).toBe(dataRightsCopy.errors[code]);
  });

  it.each(["future_failure", "__proto__", "constructor", "toString", "hasOwnProperty"])("fails closed for runtime-unmapped command code %s without reflecting metadata", async runtimeCode => {
    const logs = captureLogStreams();
    try {
      // Deliberately cross the static type boundary to model an unmapped runtime result.
      const response = await apiRoute(request(), () => ({ ok: false, code: runtimeCode as ErrorCode,
        field: "PRIVATE_FIELD", retryAfter: 10, message: "PRIVATE_MESSAGE" }));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ ok: false, code: "server_error" });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      expect(response.headers.has("Retry-After")).toBe(false);
      // Inherited object properties use the fallback directly, rather than an invalid
      // Response status throwing through the unrelated unexpected-exception path.
      expect(logs.stderr).not.toHaveBeenCalled();
    } finally { logs.restore(); }
  });

  it.each(searchRoutes)("normalizes %s without retaining its identifier, query or fragment", (path, template) => {
    const normalized = normalizeRoute(`https://example.com${path}?confirmation=PRIVATE_CONFIRMATION#PRIVATE`);
    expect(normalized).toBe(template);
    expect(normalized).not.toContain("PRIVATE");
  });
});
