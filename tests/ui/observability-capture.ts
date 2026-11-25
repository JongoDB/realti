import { expect, test } from "@playwright/test";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { seedBuyerSession } from "./session";
import { appOrigin } from "./env.mjs";
import { captureCspViolations } from "./csp-violations";
import { sessionCookieSecure } from "../../lib/session-cookie";

const enabled = process.env.E2E_OBSERVABILITY === "1";
if (process.env.E2E_OBSERVABILITY_PROOF === "1" && (!enabled || !/^55\d{3}$/.test(process.env.E2E_INGEST_PORT ?? "") || process.env.E2E_NEXT !== "start")) {
  throw new Error("RLT-106 observability proof requires production mode and a local fake-ingest port");
}
const scratch = process.env.E2E_ERROR_SCRATCH ?? join(tmpdir(), "realti-rlt106");
const canaries = ["HOUSEHOLD_EMAIL_CANARY@example.com", "PRIVATE_NOTE_CANARY", "PRIVATE_DOCUMENT_CANARY", "INVITE_TOKEN_CANARY", "URL_QUERY_CANARY", "STACK_FILENAME_CANARY"];
function checkEnvelope(bytes: string) {
  for (const canary of canaries) expect(bytes).not.toContain(canary);
  const [header, item, event] = bytes.trim().split("\n").map(line => JSON.parse(line));
  expect(Object.keys(header).sort()).toEqual(["dsn", "event_id", "sent_at"]);
  expect(item).toEqual({ type: "event" });
  expect(Object.keys(event).sort()).toEqual(expect.arrayContaining(["event_id", "exception", "level"]));
  expect(Object.keys(event).every(key => ["event_id", "timestamp", "platform", "level", "release", "environment", "transaction", "exception", "sdk"].includes(key))).toBe(true);
  expect(event.sdk).toEqual({ name: "realti.observability", version: expect.stringMatching(/^\d+\.\d+\.\d+/), settings: { infer_ip: "never" } });
  expect(event.exception.values.length).toBeGreaterThanOrEqual(3);
  expect(event.exception.values.some((node: { stacktrace: { frames: unknown[] } }) => node.stacktrace.frames.length > 0)).toBe(true);
  expect(event.exception.values.some((node: { type: string }) => node.type === "TypeError")).toBe(true);
  const root = event.exception.values.find((node: { mechanism: { exception_id: number } }) => node.mechanism.exception_id === 0);
  expect(root.mechanism).toMatchObject({ is_exception_group: true });
  expect(event.exception.values.filter((node: { mechanism: { parent_id?: number } }) => node.mechanism.parent_id === 0)).toHaveLength(2);
}

export function registerObservabilityTests() {
test.describe("docs/specs/ci-hardening.md · RLT-106 production error capture", () => {
  test("server render, action, caught operation, browser throw, rejection and boundary each report once; absent DSN sends nothing", async ({ page, context }) => {
    const violations = await captureCspViolations(context);
    const monitoringRequests: string[] = [];
    await context.route("**/*", route => {
      if (/\.sentry\.io/.test(new URL(route.request().url()).hostname)) {
        monitoringRequests.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    const buyer = await seedBuyerSession();
    await context.addCookies([{ name: buyer.cookieName, value: buyer.cookieValue, domain: new URL(appOrigin).hostname, path: "/", httpOnly: true, sameSite: "Lax", secure: sessionCookieSecure }]);
    const errors: Error[] = [];
    page.on("pageerror", error => errors.push(error));
    await page.goto("/__e2e/observability");
    await expect(page.getByRole("button", { name: "Browser throw" })).toBeVisible();
    for (const label of ["Browser throw", "Browser rejection", "Boundary failure"]) {
      await page.getByRole("button", { name: label }).click();
      if (label === "Boundary failure") await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    }
    await page.goto("/__e2e/observability");
    await page.getByRole("button", { name: "Caught operation" }).click();
    await expect(page.getByText("Operation preserved")).toBeVisible();
    await page.getByRole("button", { name: "Action failure" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await page.goto("/__e2e/observability?failure=server");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    if (enabled) {
      const records = async () => (await readFile(join(scratch, "envelopes.jsonl"), "utf8")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
      await expect.poll(async () => (await records()).length).toBe(6);
      const captured = await records();
      expect(captured.filter(record => record.browser)).toHaveLength(3);
      expect(captured.filter(record => !record.browser)).toHaveLength(3);
      await mkdir(scratch, { recursive: true });
      for (const [index, record] of captured.entries()) {
        checkEnvelope(record.body);
        expect(record.url).toBe("/api/1/envelope/");
        expect(record.auth).toBe(`Sentry sentry_version=7,sentry_key=${"a".repeat(32)}`);
        await writeFile(join(scratch, `${record.browser ? "browser" : "server"}-${index}.envelope`), record.body);
      }
      const stdout = await readFile(join(scratch, "server-output.log"), "utf8");
      for (const canary of canaries) expect(stdout).not.toContain(canary);
      expect(stdout).toContain("AggregateError");
    }
    expect(monitoringRequests).toEqual([]);
    expect(violations).toEqual([]);
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });
});

}
