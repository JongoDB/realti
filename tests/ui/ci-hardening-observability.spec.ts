import { expect, test } from "@playwright/test";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { seedBuyerSession } from "./session";
import { appOrigin } from "./env.mjs";

const enabled = process.env.E2E_OBSERVABILITY === "1";
const scratch = process.env.E2E_ERROR_SCRATCH ?? join(tmpdir(), "realti-rlt106");
const canaries = ["HOUSEHOLD_EMAIL_CANARY@example.com", "PRIVATE_NOTE_CANARY", "PRIVATE_DOCUMENT_CANARY", "INVITE_TOKEN_CANARY", "URL_QUERY_CANARY", "STACK_FILENAME_CANARY"];
function checkEnvelope(bytes: string) {
  for (const canary of canaries) expect(bytes).not.toContain(canary);
  const [header, item, event] = bytes.trim().split("\n").map(line => JSON.parse(line));
  expect(Object.keys(header).sort()).toEqual(["event_id", "sent_at"]);
  expect(item).toEqual({ type: "event" });
  expect(Object.keys(event).sort()).toEqual(expect.arrayContaining(["event_id", "exception", "level"]));
  expect(Object.keys(event).every(key => ["event_id", "exception", "level", "release", "transaction"].includes(key))).toBe(true);
  expect(event.exception.values.length).toBeGreaterThanOrEqual(3);
  expect(event.exception.values.some((node: { type: string }) => node.type === "TypeError")).toBe(true);
  expect(event.exception.values[0].mechanism.data).toMatchObject({ cause: "1", errors: "1,2" });
}

test.describe("docs/specs/ci-hardening.md · RLT-106 production error capture", () => {
  test("server render, action, caught operation, browser throw, rejection and boundary each report once; absent DSN sends nothing", async ({ page, context }) => {
    const monitoringRequests: string[] = [];
    await context.route("**/*", route => {
      if (/\.sentry\.io/.test(new URL(route.request().url()).hostname)) {
        monitoringRequests.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    const buyer = await seedBuyerSession();
    await context.addCookies([{ name: buyer.cookieName, value: buyer.cookieValue, url: appOrigin }]);
    const errors: Error[] = [];
    page.on("pageerror", error => errors.push(error));
    await page.goto("/_e2e/observability");
    await expect(page.getByRole("button", { name: "Browser throw" })).toBeVisible();
    if (enabled) await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { __rlt106Ready?: boolean }).__rlt106Ready))).toBe(true);
    for (const label of ["Browser throw", "Browser rejection", "Boundary failure"]) {
      await page.getByRole("button", { name: label }).click();
      if (label === "Boundary failure") await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    }
    if (enabled) {
      await expect.poll(() => page.evaluate(() => (window as unknown as { __rlt106Envelopes?: string[] }).__rlt106Envelopes?.length ?? 0)).toBe(3);
      const browser = await page.evaluate(() => (window as unknown as { __rlt106Envelopes: string[] }).__rlt106Envelopes);
      await mkdir(scratch, { recursive: true });
      for (const [index, bytes] of browser.entries()) { checkEnvelope(bytes); await writeFile(join(scratch, `browser-${index}.envelope`), bytes); }
    }
    await page.goto("/_e2e/observability");
    await page.getByRole("button", { name: "Caught operation" }).click();
    await expect(page.getByText("Operation preserved")).toBeVisible();
    await page.getByRole("button", { name: "Action failure" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await page.goto("/_e2e/observability?failure=server");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    if (enabled) {
      await expect.poll(async () => (await readFile(join(scratch, "server.envelopes.jsonl"), "utf8")).trim().split("\n").length).toBe(3);
      const lines = (await readFile(join(scratch, "server.envelopes.jsonl"), "utf8")).trim().split("\n");
      for (const line of lines) checkEnvelope(JSON.parse(line));
    }
    expect(monitoringRequests).toEqual([]);
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });
});
