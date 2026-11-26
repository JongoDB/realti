import { APIError } from "better-auth/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { NextRequest } from "next/server";
import { proxy, config } from "../../proxy";
import { apiFailureSchema, apiResponseSchema } from "../../lib/api/v1/common";
import { apiRoute } from "../../lib/api/v1/transport";
import { errorMessage, type ErrorCode } from "../../lib/errors";
import { requireMember } from "../../lib/authz";
import { createSearch } from "../../lib/searches/create-search";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { LimitStorageError } from "../../lib/rate-limits";
import { setErrorSink } from "../../lib/observability/capture";
import { buildErrorEvent, type ErrorEvent } from "../../lib/observability/sentry";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";
import { setTestRequestHeaders, testRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

let cookie = "";
let buyerId = "";
let fixtureMailer: MemoryMailer;
function request(headers: HeadersInit = { "X-Realti-App": "0.2.0/1", cookie }) {
  return new Request("http://localhost:3000/api/v1/searches/example/homes", { headers });
}

const browserHeaders: HeadersInit[] = [
  {}, { "X-Realti-App": "" }, { "X-Realti-App": "   " },
  { "X-Realti-App": "0.2.0/1", origin: "http://localhost:3000" },
  { "X-Realti-App": "0.2.0/1", origin: "null" },
  { "X-Realti-App": "0.2.0/1", origin: "" },
];

describe("docs/specs/native-apps.md · RLT-148 shared API transport", () => {
  beforeEach(async () => {
    const { mailer } = await resetApp();
    fixtureMailer = mailer;
    const buyer = await signIn("api-default@example.com", mailer);
    buyerId = buyer.userId;
    cookie = testRequestHeaders.current.get("cookie")!;
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("keeps v1 under the same proxy coverage and handler-local guard as native APIs", () => {
    const matcher = new RegExp(config.matcher[0]);
    for (const path of ["/api/native/handoff", "/api/v1/searches/example/homes"]) {
      expect(matcher.test(path)).toBe(true);
      const response = proxy(new NextRequest(`http://localhost:3000${path}`, {
        headers: { "x-forwarded-for": "192.0.2.10", "x-real-ip": "127.0.0.1" },
      }));
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it.each(browserHeaders)("refuses browser requests before work: %j", async headers => {
    const response = await apiRoute(request(headers), () => { throw new Error("work must not run"); });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ ok: false, code: "forbidden" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
  });

  it("uses only the Request cookie, not the ambient signed-in session", async () => {
    const { mailer } = await resetApp();
    const person = await signIn("api-transport@example.com", mailer);
    const headers = new Headers(testRequestHeaders.current);
    headers.set("X-Realti-App", "0.2.0/1");
    const missing = await apiRoute(request({ "X-Realti-App": "0.2.0/1" }), () => { throw new Error("anonymous work must not run"); });
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ ok: false, code: "unauthenticated" });
    setTestRequestHeaders(new Headers());
    const authenticated = await apiRoute(request(headers), actor => ({ ok: true, actor }));
    expect(authenticated.status).toBe(200);
    expect(await authenticated.json()).toEqual({ ok: true, data: { actor: person.userId } });
    expect(authenticated.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses forged client headers naming a real active buyer without a cookie", async () => {
    const search = await createSearch(buyerId, "Real header target");
    if (!search.ok) throw new Error(search.code);
    const response = await apiRoute(request({
      "X-Realti-App": "0.2.0/1", "x-forwarded-for": "192.0.2.10", "x-real-ip": "127.0.0.1",
      "x-vercel-forwarded-for": "192.0.2.11", "x-realti-test-ip": "192.0.2.12", "x-realti-user-id": buyerId,
    }), actor => requireMember(actor, search.searchId));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, code: "unauthenticated" });
  });

  it("keeps the valid cookie's buyer identity when client headers name another active buyer", async () => {
    const first = await createSearch(buyerId, "Forged header owner");
    if (!first.ok) throw new Error(first.code);
    const real = await signIn("api-real-cookie@example.com", fixtureMailer);
    const second = await createSearch(real.userId, "Cookie owner");
    if (!second.ok) throw new Error(second.code);
    const response = await apiRoute(request({
      "X-Realti-App": "0.2.0/1", cookie: testRequestHeaders.current.get("cookie")!,
      "x-forwarded-for": "192.0.2.10", "x-real-ip": "127.0.0.1",
      "x-vercel-forwarded-for": "192.0.2.11", "x-realti-test-ip": "192.0.2.12", "x-realti-user-id": buyerId,
    }), async actor => {
      const access = await requireMember(actor, second.searchId);
      return access.ok ? { ok: true, actorUserId: access.userId, role: access.role } : access;
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { actorUserId: real.userId, role: "buyer" } });
  });

  it("wraps command success fields and supports empty success", async () => {
    const response = await apiRoute(request(), async () => ({ ok: true, homes: [{ id: "home" }], count: 1 }));
    const schema = apiResponseSchema(z.object({ homes: z.array(z.object({ id: z.string() })), count: z.number() }));
    expect(schema.parse(await response.json())).toEqual({ ok: true, data: { homes: [{ id: "home" }], count: 1 } });
    expect(await (await apiRoute(request(), () => ({ ok: true }))).json()).toEqual({ ok: true, data: {} });
  });

  it.each<[ErrorCode, number]>([
    ["validation", 400], ["unauthenticated", 401], ["forbidden", 403], ["not_found", 404],
    ["offer_history_exists", 409], ["duplicate_home", 409], ["home_cap", 409],
    ["remove_failed", 500], ["server_error", 500],
    ["auth_rate", 429], ["email_rate", 429], ["listing_read_rate", 429],
    ["comment_rate", 429], ["invite_rate", 429], ["limit_unavailable", 503],
    ["invalid_url", 400], ["https_required", 400], ["host_not_allowed", 400],
    ["photo_type", 400], ["photo_too_large", 400], ["code_invalid", 400], ["code_expired", 400],
    ["passkey_unknown", 400], ["passkey_failed", 400], ["no_access", 403], ["invite_email_mismatch", 403],
    ["intake_unreadable", 500], ["illegal_transition", 409], ["stale_step", 409], ["step_read_only", 409],
    ["generated_step_requires_removal", 409], ["date_ineligible", 409], ["date_review_required", 409],
    ["date_unresolved", 409], ["stale_proposal", 409], ["stale_review", 409], ["immutable", 409],
    ["photo_cap", 409], ["invite_revoked", 409], ["invite_expired", 409], ["already_member", 409],
    ["role_cap", 409], ["search_cap", 409], ["offer_open_exists", 409], ["deal_open_exists", 409], ["criterion_cap", 409],
  ])("maps %s to %i without leaking command extras", async (code, status) => {
    const response = await apiRoute(request(), () => ({ ok: false, code, message: "PRIVATE", homeId: "PRIVATE" }));
    expect(response.status).toBe(status);
    const raw = await response.json();
    expect(raw).toEqual({ ok: false, code });
    expect(apiFailureSchema.parse(raw)).toEqual({ ok: false, code });
    expect(response.headers.get("cache-control")).toBe("no-store");
    if (status === 429 || status === 503) expect(response.headers.get("Retry-After")).toBe("60");
  });

  it("keeps validation fields, normalizes retry seconds, and puts retry metadata only in headers", async () => {
    const invalid = await apiRoute(request(), () => ({ ok: false, code: "validation", field: "vote" }));
    expect(await invalid.json()).toEqual({ ok: false, code: "validation", field: "vote" });
    const limited = await apiRoute(request(), () => ({ ok: false, code: "listing_read_rate", retryAfter: 2.2 }));
    expect(limited.headers.get("Retry-After")).toBe("3");
    expect(limited.headers.get("X-Retry-After")).toBe("3");
    expect(await limited.json()).toEqual({ ok: false, code: "listing_read_rate" });
  });

  it.each([0, -3, Number.NaN, Number.POSITIVE_INFINITY])("bounds invalid retry metadata %s", async retryAfter => {
    const response = await apiRoute(request(), () => ({ ok: false, code: "limit_unavailable", retryAfter }));
    expect(response.headers.get("Retry-After")).toBe(Number.isFinite(retryAfter) ? "1" : "60");
  });

  it("preserves typed thrown auth limits and storage outages", async () => {
    const limited = await apiRoute(request(), () => { throw new APIError("TOO_MANY_REQUESTS", { code: "email_rate", retryAfter: 8.1 }); });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("9");
    expect(await limited.json()).toEqual({ ok: false, code: "email_rate" });
    const unavailable = await apiRoute(request(), () => { throw new LimitStorageError(new Error("PRIVATE")); });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("Retry-After")).toBe("60");
    expect(await unavailable.json()).toEqual({ ok: false, code: "limit_unavailable" });
  });

  it("sanitizes unexpected exceptions on the wire and stderr", async () => {
    const logs = captureLogStreams();
    const reports: (ErrorEvent | null)[] = [];
    const sink = vi.fn((error, details) => { reports.push(buildErrorEvent(error, details)); });
    setErrorSink(sink);
    const cause = new TypeError("PRIVATE email=private@example.com address=123 Private St cookie=secret");
    cause.stack = "TypeError: PRIVATE\n    at fixture (.next/server/chunks/abc123.js:10:3)";
    const error = new Error("PRIVATE", { cause });
    try {
      const response = await apiRoute(request(), () => { throw error; });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ ok: false, code: "server_error" });
      expect(logs.stdout).not.toHaveBeenCalled();
      expect(logs.stderr).toHaveBeenCalled();
      expect(JSON.stringify(logs.lines())).not.toMatch(/PRIVATE|private@example|123 Private|secret/);
      expect(logs.lines().map(line => JSON.parse(line))).toContainEqual(expect.objectContaining({ level: "error", code: "server_error" }));
      const diagnostic = logs.lines().map(line => JSON.parse(line)).find(entry => entry.code === "server_error");
      expect(diagnostic.error.nodes).toHaveLength(2);
      expect(diagnostic.error.nodes[1].stack).toEqual([{ filename: ".next/server/chunks/abc123.js", lineno: 10, colno: 3 }]);
      expect(sink).toHaveBeenCalledExactlyOnceWith(error, expect.objectContaining({ handled: true }));
      expect(reports[0]?.transaction).toBe("/api/v1/searches/[searchId]/homes");
      expect(reports[0]?.exception.values).toHaveLength(2);
      expect(JSON.stringify(reports)).not.toMatch(/PRIVATE|private@example|123 Private|secret/);
      expect(errorMessage("server_error")).toBe("Couldn't finish that request. Try again.");
    } finally { logs.restore(); setErrorSink(() => {}); }
  });

  it("response schemas tolerate future codes and strip metadata but reject malformed known shapes", () => {
    expect(apiFailureSchema.parse({ ok: false, code: "future_refusal", retryAfter: 3, message: "extra" })).toEqual({ ok: false, code: "future_refusal" });
    expect(apiFailureSchema.parse({ ok: false, code: "validation", field: "vote", extra: true })).toEqual({ ok: false, code: "validation", field: "vote" });
    expect(apiFailureSchema.safeParse({ ok: false, code: 3 }).success).toBe(false);
    expect(apiFailureSchema.safeParse({ ok: false, code: "validation", field: 3 }).success).toBe(false);
    expect(apiResponseSchema(z.object({ count: z.number() })).safeParse({ ok: true, data: { count: "1" } }).success).toBe(false);
  });
});
