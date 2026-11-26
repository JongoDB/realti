vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
const policy = vi.hoisted(() => ({ readReminderGroup: vi.fn(), evaluateReminder: vi.fn(), scanStart: vi.fn(), ReminderScanInterrupted: class ReminderScanInterrupted extends Error {} }));
vi.mock("../../lib/notifications/reminders", () => policy);
vi.mock("../../lib/notifications/scan-order", async importOriginal => ({ ...await importOriginal<typeof import("../../lib/notifications/scan-order")>(), notificationScanStart: policy.scanStart }));
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, notificationDeliveries, notificationDigestItems, notificationPreferences, notificationRuntime, steps } from "../../lib/db/schema";
import type { Mailer } from "../../lib/email/mailer";
import { MailFailure } from "../../lib/email/failure";
import * as foundation from "../../lib/notifications/envelopes";
import * as meter from "../../lib/email/meter";
import * as capture from "../../lib/observability/capture";
import { renderEnvelope } from "../../lib/notifications/template";
import { queueDailyEnvelope } from "../../lib/notifications/envelopes";
import { resetApp } from "../helpers/db";
import { fakeEligibility, selectedRuntime } from "./fixtures";
import { datedReminderFixture } from "./reminder-fixtures";

const start = new Date("2026-11-25T12:00:00Z");
const scanComplete = "ffffffff-ffff-ffff-ffff-ffffffffffff";
type Group = { preferenceId: string; searchId: string; userId: string; batchOn: string; opportunities: Parameters<typeof queueDailyEnvelope>[0]["opportunities"]; priority: 0 | 1 | 3; oldestOn: string };
let clock: Date;
let elapsed: number;
const groups = new Map<string, Group>();
const options = () => ({ now: () => clock, elapsed: () => elapsed, wait: async (ms: number) => { elapsed += ms; clock = new Date(clock.getTime() + ms); }, random: () => 0 });
async function group(count = 3, priority: 0 | 1 | 3 = 0) {
  const fixture = await datedReminderFixture(count, `worker-${crypto.randomUUID()}@example.com`);
  const [pref] = await getDb().select().from(notificationPreferences).where(eq(notificationPreferences.searchId, fixture.searchId));
  const value: Group = { ...fixture, preferenceId: pref.id, userId: fixture.owner.id, priority, oldestOn: fixture.batchOn };
  groups.set(pref.id, value);
  return value;
}
async function worker() { return import("../../lib/notifications/worker"); }
async function route() { return import("../../app/api/cron/notifications/route"); }

describe("docs/specs/notifications.md · bounded reminder worker and Cron", () => {
  beforeEach(async () => {
    clock = new Date(start); elapsed = 0; groups.clear(); policy.scanStart.mockReset().mockReturnValue("00000000-0000-0000-0000-000000000000");
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(start);
    await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook-secret");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    await getDb().insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", generation: 1 });
    policy.readReminderGroup.mockReset().mockImplementation(async (_tx, id) => groups.get(id) ?? null);
    policy.evaluateReminder.mockReset().mockImplementation(fakeEligibility());
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("collects a whole group before freezing one foundation envelope and rechecks before attempts", async () => {
    const g = await group(103); const transport = { send: vi.fn<Mailer["send"]>(async () => ({ providerId: "worker-provider" })) };
    const result = await (await worker()).runNotificationWorker({ ...options(), transport });
    expect(result.code).toBe("ok");
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(transport.send.mock.calls[0][0]).toMatchObject({ text: expect.stringContaining("Due today in your Plan: 103 steps") });
    expect(policy.readReminderGroup).toHaveBeenCalledWith(expect.anything(), g.preferenceId, start, expect.any(Function));
    expect(policy.evaluateReminder.mock.calls.length).toBeGreaterThanOrEqual(206);
    const [runtime] = await getDb().select().from(notificationRuntime);
    expect(runtime).toMatchObject({ cursor: scanComplete, batchOn: "2026-11-25", leaseToken: null, lastSuccessAt: clock });
    expect(await getDb().select().from(mailAttempts)).toHaveLength(1);
  });

  it.each([
    ["VERCEL_ENV", "preview"], ["VERCEL_ENV", ""], ["NOTIFY_SEND_ENABLED", "false"], ["NOTIFY_SEND_ENABLED", "1"],
    ["VERCEL_PROJECT_ID", "wrong"], ["BETTER_AUTH_URL", "https://other.example"], ["RESEND_WEBHOOK_SECRET", ""],
    ["EMAIL_FROM", ""], ["EMAIL_REPLY_TO", ""], ["MAIL_HASH_KEY", ""], ["MAIL_UNSUBSCRIBE_KEY", ""],
  ])("closed %s=%s makes zero transport calls", async (key, value) => {
    await group(); vi.stubEnv(key, value);
    const send = vi.fn();
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(send).not.toHaveBeenCalled(); expect(policy.readReminderGroup).not.toHaveBeenCalled();
  });

  it("does not clear a live 330-second run lease", async () => {
    await group(); const token = crypto.randomUUID();
    await getDb().update(notificationRuntime).set({ leaseToken: token, leaseExpiresAt: new Date(start.getTime() + 330_000) });
    const send = vi.fn();
    expect((await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).code).toBe("busy");
    expect((await getDb().select().from(notificationRuntime))[0].leaseToken).toBe(token);
    expect(send).not.toHaveBeenCalled();
  });

  it("checkpoints only complete groups, resumes discovery, and resets a prior-day UUID cursor", async () => {
    const a = await group(); const b = await group(); const sorted = [a, b].sort((x, y) => x.preferenceId.localeCompare(y.preferenceId));
    const transport = { send: vi.fn(async () => ({ providerId: crypto.randomUUID() })) };
    policy.readReminderGroup.mockImplementation(async (_tx, id) => { if (id === sorted[1].preferenceId) elapsed = 240_000; return groups.get(id); });
    expect((await (await worker()).runNotificationWorker({ ...options(), transport })).code).toBe("deferred");
    expect(transport.send).not.toHaveBeenCalled();
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(sorted[0].preferenceId);
    elapsed = 0; policy.readReminderGroup.mockImplementation(async (_tx, id) => groups.get(id));
    await (await worker()).runNotificationWorker({ ...options(), transport });
    expect(transport.send).toHaveBeenCalledTimes(2);
    await getDb().update(notificationRuntime).set({ batchOn: "2026-11-24", cursor: sorted[1].preferenceId });
    policy.readReminderGroup.mockClear();
    await (await worker()).runNotificationWorker({ ...options(), transport });
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual(sorted.map(g => g.preferenceId));
    expect(transport.send).toHaveBeenCalledTimes(2);
  });

  it("completed discovery is durable: a same-day owner retry scans no preferences, while a new day restarts", async () => {
    const g = await group(1); const send = vi.fn<Mailer["send"]>();
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(scanComplete);
    policy.readReminderGroup.mockClear();
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(policy.readReminderGroup).not.toHaveBeenCalled(); expect(send).toHaveBeenCalledTimes(1);
    clock = new Date("2026-11-26T12:00:00Z"); vi.setSystemTime(clock); elapsed = 0;
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual([g.preferenceId]);
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ batchOn: "2026-11-26", cursor: scanComplete });
  });

  it("reserves 60 seconds for sending discovered work and resumes partial discovery on the next run", async () => {
    const gs = [await group(1), await group(1), await group(1)].sort((a, b) => a.preferenceId.localeCompare(b.preferenceId));
    const send = vi.fn<Mailer["send"]>();
    let discoveryMs = 0;
    policy.readReminderGroup.mockImplementation(async (_tx, id) => { elapsed += 90_000; discoveryMs += 90_000; return groups.get(id); });
    const first = await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(first).toMatchObject({ code: "deferred", groups: 1, firstAttempts: 1, accepted: 1 });
    expect(discoveryMs).toBe(180_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ cursor: gs[0].preferenceId, lastSuccessAt: null });
    expect(await getDb().select().from(notificationDeliveries)).toHaveLength(1);
    policy.readReminderGroup.mockReset().mockImplementation(async (_tx, id) => groups.get(id)); elapsed = 0;
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "ok", firstAttempts: 2, accepted: 2 });
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual(gs.slice(1).map(g => g.preferenceId));
    expect(send).toHaveBeenCalledTimes(3);
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(scanComplete);
  });

  it("a partial batch prioritizes only durable discovered groups; an unseen day-of group waits for resume", async () => {
    const gs = [await group(1), await group(1), await group(1)].sort((a, b) => a.preferenceId.localeCompare(b.preferenceId));
    gs[0].opportunities[0].lead = 3; gs[1].opportunities[0].lead = 1; gs[2].opportunities[0].lead = 0;
    policy.readReminderGroup.mockImplementation(async (_tx, id) => { elapsed += 60_000; return groups.get(id); });
    const send = vi.fn<Mailer["send"]>();
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "deferred", firstAttempts: 2 });
    expect(send.mock.calls.map(([mail]) => mail.text)).toEqual([expect.stringContaining("Tomorrow: 1 step"), expect.stringContaining("3 days away: 1 step")]);
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(gs[1].preferenceId);
    policy.readReminderGroup.mockReset().mockImplementation(async (_tx, id) => groups.get(id)); elapsed = 0;
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(send).toHaveBeenCalledTimes(3); expect(send.mock.calls[2][0].text).toContain("Due today in your Plan: 1 step");
  });

  it("refuses 09:59 UTC without altering yesterday's cursor or queue, then begins the new batch at 10:00", async () => {
    await group(1); const priorCursor = crypto.randomUUID(); const priorSuccess = new Date("2026-11-24T12:00:00Z");
    await getDb().update(notificationRuntime).set({ batchOn: "2026-11-24", cursor: priorCursor, lastSuccessAt: priorSuccess });
    clock = new Date("2026-11-25T09:59:59.999Z"); vi.setSystemTime(clock);
    const before = (await getDb().select().from(notificationRuntime))[0]; const send = vi.fn<Mailer["send"]>();
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toEqual({ code: "too_early", groups: 0, firstAttempts: 0, attempts: 0, accepted: 0 });
    expect((await getDb().select().from(notificationRuntime))[0]).toEqual(before);
    expect(send).not.toHaveBeenCalled(); expect(policy.readReminderGroup).not.toHaveBeenCalled();
    clock = new Date("2026-11-25T10:00:00Z"); vi.setSystemTime(clock);
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "ok", firstAttempts: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("scans the date-derived suffix inclusively, wraps once, and checkpoints completion after the prefix", async () => {
    const gs = [await group(1), await group(1), await group(1)];
    const boundary = "2e3a6b47-afe7-658e-5c86-9a3a1a67863f";
    const ids = ["10000000-0000-4000-8000-000000000000", boundary, "90000000-0000-4000-8000-000000000000"];
    for (let n = 0; n < gs.length; n++) {
      const previous = gs[n].preferenceId;
      await getDb().update(notificationPreferences).set({ id: ids[n] }).where(eq(notificationPreferences.id, previous));
      groups.delete(previous); gs[n].preferenceId = ids[n]; groups.set(ids[n], gs[n]);
    }
    policy.scanStart.mockReturnValue(boundary);
    const send = vi.fn<Mailer["send"]>();
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "ok", groups: 3, accepted: 3 });
    expect(policy.scanStart).toHaveBeenCalledWith("2026-11-25");
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual([ids[1], ids[2], ids[0]]);
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(scanComplete);
    policy.readReminderGroup.mockClear();
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(policy.readReminderGroup).not.toHaveBeenCalled(); expect(send).toHaveBeenCalledTimes(3);
  });

  it("resumes a checkpoint at the wrap marker and a partial prefix without rescanning the suffix", async () => {
    const gs = [await group(1), await group(1), await group(1), await group(1)];
    const boundary = "80000000-0000-4000-8000-000000000000";
    const ids = ["10000000-0000-4000-8000-000000000000", "30000000-0000-4000-8000-000000000000", boundary, "90000000-0000-4000-8000-000000000000"];
    for (let n = 0; n < gs.length; n++) {
      const previous = gs[n].preferenceId;
      await getDb().update(notificationPreferences).set({ id: ids[n] }).where(eq(notificationPreferences.id, previous));
      groups.delete(previous); gs[n].preferenceId = ids[n]; groups.set(ids[n], gs[n]);
    }
    policy.scanStart.mockReturnValue(boundary);
    // A prior invocation finished the suffix and committed the wrap transition.
    await getDb().update(notificationRuntime).set({ batchOn: "2026-11-25", cursor: "00000000-0000-0000-0000-000000000000" });
    policy.readReminderGroup.mockImplementation(async (_tx, id) => { elapsed += 90_000; return groups.get(id); });
    const send = vi.fn<Mailer["send"]>();
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "deferred", groups: 1, accepted: 1 });
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(ids[0]);
    policy.readReminderGroup.mockReset().mockImplementation(async (_tx, id) => groups.get(id)); elapsed = 0;
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "ok", groups: 1, accepted: 1 });
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual([ids[1]]);
    expect((await getDb().select().from(notificationRuntime))[0].cursor).toBe(scanComplete);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("a new date resets partial rotation and computes the new deterministic boundary", async () => {
    const gs = [await group(1), await group(1), await group(1)];
    const ids = ["10000000-0000-4000-8000-000000000000", "40000000-0000-4000-8000-000000000000", "90000000-0000-4000-8000-000000000000"];
    for (let n = 0; n < gs.length; n++) {
      const previous = gs[n].preferenceId;
      await getDb().update(notificationPreferences).set({ id: ids[n] }).where(eq(notificationPreferences.id, previous));
      groups.delete(previous); gs[n].preferenceId = ids[n]; groups.set(ids[n], gs[n]);
    }
    await getDb().update(notificationRuntime).set({ batchOn: "2026-11-24", cursor: ids[1] });
    policy.scanStart.mockImplementation(day => day === "2026-11-25" ? "2e3a6b47-afe7-658e-5c86-9a3a1a67863f" : "59a3d019-9910-9969-9e99-bdc625106446");
    policy.readReminderGroup.mockResolvedValue(null);
    await (await worker()).runNotificationWorker(options());
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual([ids[1], ids[2], ids[0]]);
    clock = new Date("2026-11-26T12:00:00Z"); vi.setSystemTime(clock); policy.readReminderGroup.mockClear();
    await (await worker()).runNotificationWorker(options());
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual([ids[2], ids[0], ids[1]]);
  });

  it.each(["attempted", "budget"] as const)("pre-10:00 drains a previous-batch %s frozen envelope without discovering or taking a new daily slot", async kind => {
    clock = new Date("2026-11-25T23:55:00Z"); vi.setSystemTime(clock);
    const g = await group(1), unused = await group(1);
    for (const value of [g, unused]) for (const opportunity of value.opportunities) {
      opportunity.zone = "America/New_York"; opportunity.expiresAt = new Date("2026-11-26T05:00:00Z");
    }
    const deps = { evaluate: policy.evaluateReminder, now: () => clock, random: () => 0 };
    const envelope = await queueDailyEnvelope(g, deps);
    await queueDailyEnvelope(unused, deps);
    const run = await selectedRuntime(clock);
    const handoff = vi.fn<Mailer["send"]>(async () => { throw new MailFailure("server", 65 * 60_000); });
    expect(await foundation.dispatchEnvelope(envelope!.id, run, { ...deps, transport: { send: handoff }, canDispatch: () => kind !== "budget" })).toBe("pending");
    expect(handoff).toHaveBeenCalledTimes(kind === "attempted" ? 1 : 0);
    const [frozen] = await getDb().select().from(notificationDeliveries).where(eq(notificationDeliveries.id, envelope!.id));
    expect(frozen.signingIssuedAt).not.toBeNull();
    expect(frozen.firstAttemptAt === null).toBe(kind === "budget");
    const body = renderEnvelope({ id: frozen.id, searchId: g.searchId, preferenceId: g.preferenceId, batchOn: g.batchOn,
      evaluatedAt: frozen.evaluatedAt!, issuedAt: frozen.signingIssuedAt!, keyVersion: frozen.signingKeyVersion!,
      counts: frozen.counts!, reminders: frozen.reminders, digest: frozen.digest, origin: "https://realti.example" });
    // Even a frozen current-date row must never be admitted by retry-only mode.
    await getDb().insert(notificationDeliveries).values({ searchId: g.searchId, userId: g.userId, batchOn: "2026-11-26", state: "pending", expiresAt: new Date("2026-11-27T05:00:00Z"), signingIssuedAt: clock });
    const priorSuccess = new Date("2026-11-24T12:00:00Z");
    await getDb().update(notificationRuntime).set({ batchOn: g.batchOn, cursor: unused.preferenceId, lastSuccessAt: priorSuccess, runStartedAt: clock });
    const controls = (await getDb().select().from(notificationDeliveries)).filter(row => row.id !== frozen.id).sort((a, b) => a.id.localeCompare(b.id));
    clock = new Date("2026-11-26T01:00:00Z"); vi.setSystemTime(clock); elapsed = 0;
    const send = vi.fn<Mailer["send"]>(async () => ({ providerId: "early-frozen-provider" }));
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "ok", groups: 0, firstAttempts: kind === "budget" ? 1 : 0, attempts: 1, accepted: 1 });
    expect(policy.readReminderGroup).not.toHaveBeenCalled(); expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject(body);
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ batchOn: g.batchOn, cursor: unused.preferenceId, lastSuccessAt: priorSuccess, leaseToken: null });
    expect((await getDb().select().from(notificationDeliveries)).filter(row => row.id !== frozen.id).sort((a, b) => a.id.localeCompare(b.id))).toEqual(controls);
    expect(await getDb().select().from(notificationDeliveries)).toHaveLength(3);
    expect(await getDb().select().from(mailAttempts)).toHaveLength(kind === "budget" ? 1 : 2);
  });

  it("pre-10:00 keeps a frozen prior-batch retry deferred without looping or advancing scan progress", async () => {
    clock = new Date("2026-11-25T23:55:00Z"); vi.setSystemTime(clock);
    const g = await group(1);
    g.opportunities[0].zone = "America/New_York"; g.opportunities[0].expiresAt = new Date("2026-11-26T05:00:00Z");
    const deps = { evaluate: policy.evaluateReminder, now: () => clock, random: () => 0 };
    const envelope = await queueDailyEnvelope(g, deps); const run = await selectedRuntime(clock);
    await foundation.dispatchEnvelope(envelope!.id, run, { ...deps, transport: { send: async () => { throw new MailFailure("server", 65 * 60_000); } } });
    await getDb().update(notificationRuntime).set({ batchOn: g.batchOn, cursor: scanComplete });
    clock = new Date("2026-11-26T01:00:00Z"); vi.setSystemTime(clock); elapsed = 0;
    const send = vi.fn<Mailer["send"]>(async () => { throw new MailFailure("rate_limit", 300_000); });
    expect(await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).toMatchObject({ code: "deferred", groups: 0, firstAttempts: 0, attempts: 1, accepted: 0 });
    expect(send).toHaveBeenCalledTimes(1); expect(policy.readReminderGroup).not.toHaveBeenCalled();
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ batchOn: g.batchOn, cursor: scanComplete, lastSuccessAt: null });
    expect((await getDb().select().from(notificationDeliveries))[0]).toMatchObject({ id: envelope!.id, batchOn: g.batchOn, state: "pending", attemptCount: 2 });
  });

  it.each(["expired", "retry_window"] as const)("pre-10:00 preserves the existing %s guard and never hands off an invalid frozen envelope", async invalid => {
    clock = new Date("2026-11-25T23:55:00Z"); vi.setSystemTime(clock);
    const g = await group(1);
    g.opportunities[0].zone = "America/New_York"; g.opportunities[0].expiresAt = new Date("2026-11-26T05:00:00Z");
    const deps = { evaluate: policy.evaluateReminder, now: () => clock, random: () => 0 };
    const envelope = await queueDailyEnvelope(g, deps); const run = await selectedRuntime(clock);
    await foundation.dispatchEnvelope(envelope!.id, run, { ...deps, transport: { send: async () => { throw new MailFailure("server", 65 * 60_000); } } });
    await getDb().update(notificationRuntime).set({ batchOn: g.batchOn, cursor: scanComplete });
    clock = new Date("2026-11-26T01:00:00Z"); vi.setSystemTime(clock);
    await getDb().update(notificationDeliveries).set(invalid === "expired" ? { expiresAt: clock } : { firstAttemptAt: new Date(clock.getTime() - 23 * 3_600_000) }).where(eq(notificationDeliveries.id, envelope!.id));
    const send = vi.fn<Mailer["send"]>();
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(send).not.toHaveBeenCalled(); expect(policy.readReminderGroup).not.toHaveBeenCalled();
    expect(await getDb().select().from(mailAttempts)).toHaveLength(1);
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ batchOn: g.batchOn, cursor: scanComplete });
  });

  it("does not checkpoint or finish after losing generation ownership", async () => {
    const g = await group(); const token = crypto.randomUUID();
    policy.readReminderGroup.mockImplementation(async (tx) => { await tx.update(notificationRuntime).set({ generation: 2, leaseToken: token }); return g; });
    const send = vi.fn();
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ generation: 2, leaseToken: token, cursor: null, lastSuccessAt: null });
    expect(send).not.toHaveBeenCalled();
  });

  it("retries a frozen envelope with persisted backoff, one key, and one first attempt", async () => {
    await group(); const keys: (string | undefined)[] = [];
    const transport = { send: vi.fn(async (mail) => { keys.push(mail.idempotencyKey); if (keys.length < 3) throw new MailFailure("server"); return { providerId: "retry-provider" }; }) };
    const result = await (await worker()).runNotificationWorker({ ...options(), transport });
    expect(transport.send).toHaveBeenCalledTimes(3); expect(new Set(keys).size).toBe(1);
    expect(result.firstAttempts).toBe(1); expect(elapsed).toBeGreaterThanOrEqual(4000);
  });

  it("persists a retry beyond the remaining worker budget without sleeping or self-invoking", async () => {
    await group(); const wait = vi.fn(); const send = vi.fn(async () => { throw new MailFailure("rate_limit", 300_000); });
    await (await worker()).runNotificationWorker({ ...options(), wait, transport: { send } });
    expect(send).toHaveBeenCalledTimes(1); expect(wait).not.toHaveBeenCalled();
    expect((await getDb().select().from(notificationDeliveries))[0]).toMatchObject({ state: "pending", retryAt: new Date(start.getTime() + 300_000) });
    expect((await getDb().select().from(notificationRuntime))[0].lastSuccessAt).toBeNull();
  });

  it("ranks across a 100-preference page boundary and caps actual first attempts at 60", async () => {
    const base = await group(1);
    // Distinct recipients exercise real foundation metering, not a dispatch mock.
    const { searches, notificationUsers, memberships, user } = await import("../../lib/db/schema");
    const sourceSearch = (await getDb().select().from(searches).where(eq(searches.id, base.searchId)))[0];
    const sourceUser = (await getDb().select().from(user).where(eq(user.id, base.userId)))[0];
    const pref = (await getDb().select().from(notificationPreferences).where(eq(notificationPreferences.id, base.preferenceId)))[0];
    groups.clear(); await getDb().delete(notificationPreferences).where(eq(notificationPreferences.id, pref.id));
    for (let n = 1; n <= 101; n++) {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const uid = crypto.randomUUID(); const sid = crypto.randomUUID();
      await getDb().insert(user).values({ ...sourceUser, id: uid, email: `worker-page-${n}@example.com` });
      await getDb().insert(searches).values({ ...sourceSearch, id: sid, ownerUserId: uid });
      const mid = crypto.randomUUID();
      await getDb().insert(memberships).values({ id: mid, userId: uid, searchId: sid, role: "buyer", createdAt: start });
      await getDb().insert(notificationUsers).values({ userId: uid });
      await getDb().insert(notificationPreferences).values({ ...pref, id, userId: uid, searchId: sid, accessEpoch: { ...pref.accessEpoch!, membershipId: mid, inviteEpoch: null } });
      groups.set(id, { ...base, preferenceId: id, searchId: sid, userId: uid, priority: n === 101 ? 0 : 3,
        opportunities: base.opportunities.map(o => ({ ...o, lead: n === 101 ? 0 : 3 })) });
    }
    const send = vi.fn<Mailer["send"]>(async () => ({ providerId: crypto.randomUUID() }));
    const result = await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(policy.readReminderGroup).toHaveBeenCalledTimes(101);
    expect(send).toHaveBeenCalledTimes(60); expect(result.firstAttempts).toBe(60);
    expect(send.mock.calls[0][0].text).toContain("Due today in your Plan: 1 steps");
    expect(await getDb().select().from(notificationDeliveries)).toHaveLength(101);
  });

  it("orders day-of before day-before before three-day, including frozen retries and stable ID ties", async () => {
    const selected = await Promise.all([group(1), group(1), group(1), group(1)]);
    const leads = [3, 0, 1, 0] as const;
    policy.evaluateReminder.mockImplementation(async (_tx, opportunity) => ({ fingerprint: opportunity.fingerprint }));
    const queued = [];
    for (let n = 0; n < selected.length; n++) {
      selected[n].opportunities[0].lead = leads[n];
      selected[n].opportunities[0].dueOn = leads[n] === 3 ? "2026-11-28" : leads[n] === 1 ? "2026-11-26" : "2026-11-25";
      const envelope = await queueDailyEnvelope(selected[n], { evaluate: policy.evaluateReminder, now: () => clock });
      queued.push({ envelope: envelope!, lead: leads[n] });
    }
    const run = await selectedRuntime(clock);
    await foundation.dispatchEnvelope(queued[1].envelope.id, run, { evaluate: policy.evaluateReminder, now: () => clock,
      transport: { send: async () => { throw new MailFailure("server"); } }, random: () => 0 });
    await getDb().update(notificationRuntime).set({ leaseToken: null, leaseExpiresAt: null });
    const send = vi.fn<Mailer["send"]>(async () => ({ providerId: crypto.randomUUID() }));
    const result = await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    const expected = queued.sort((a, b) => a.lead - b.lead || a.envelope.id.localeCompare(b.envelope.id));
    expect(send.mock.calls.map(([mail]) => mail.idempotencyKey)).toEqual(expected.map(item => item.envelope.id));
    expect(result).toMatchObject({ code: "ok", firstAttempts: 3, attempts: 4, accepted: 4 });
  });
  it("Cron rejects missing/wrong credentials and passive HEAD without invoking transport", async () => {
    const r = await route(); vi.stubEnv("CRON_SECRET", "synthetic-cron-token");
    expect(r.runtime).toBe("nodejs"); expect(r.maxDuration).toBe(300);
    expect(r.HEAD().status).toBe(405);
    for (const authorization of ["", "Bearer wrong", "synthetic-cron-token"]) {
      const response = await r.GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization } }));
      expect(response.status).toBe(401); expect(response.headers.get("cache-control")).toContain("private");
    }
    vi.stubEnv("CRON_SECRET", "");
    expect((await r.GET(new Request("https://realti.example/api/cron/notifications"))).status).toBe(503);
    expect(policy.readReminderGroup).not.toHaveBeenCalled();
  });
  it.each([["VERCEL_ENV", "preview"], ["NOTIFY_SEND_ENABLED", "false"]])("authenticated Cron %s=%s stays closed", async (key, value) => {
    await group(); vi.stubEnv("CRON_SECRET", "synthetic-cron-token"); vi.stubEnv(key, value);
    const response = await (await route()).GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-cron-token" } }));
    expect(response.status).toBe(503); expect(policy.readReminderGroup).not.toHaveBeenCalled();
    expect(await getDb().select().from(mailAttempts)).toHaveLength(0);
  });
  it("cooperatively interrupts inside group work without persisting a partial cursor", async () => {
    await group();
    policy.readReminderGroup.mockImplementation(async (_tx, _id, _now, continueScan) => {
      expect(continueScan()).toBe(true); elapsed = 240_000;
      expect(continueScan()).toBe(false); throw new policy.ReminderScanInterrupted();
    });
    const send = vi.fn();
    expect((await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).code).toBe("deferred");
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ cursor: null, lastSuccessAt: null, leaseToken: null });
    expect(await getDb().select().from(notificationDeliveries)).toHaveLength(0); expect(send).not.toHaveBeenCalled();
  });
  it("rolls back a partially evaluated queue group when its worker budget runs out", async () => {
    await group(); let evaluated = 0;
    policy.evaluateReminder.mockImplementation(async (tx, opportunity) => {
      evaluated++; if (evaluated === 1) elapsed = 240_000;
      return fakeEligibility()(tx, opportunity);
    });
    const send = vi.fn();
    expect((await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).code).toBe("deferred");
    expect(evaluated).toBe(1);
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ cursor: null, leaseToken: null, lastSuccessAt: null });
    expect(await getDb().select().from(notificationDeliveries)).toHaveLength(0); expect(send).not.toHaveBeenCalled();
  });
  it("leaves the full provider timeout inside the worker budget after final eligibility work", async () => {
    await group(1); let evaluations = 0;
    policy.evaluateReminder.mockImplementation(async (tx, opportunity) => {
      const current = await fakeEligibility()(tx, opportunity);
      if (++evaluations === 2) elapsed = 235_000;
      return current;
    });
    const send = vi.fn();
    expect((await (await worker()).runNotificationWorker({ ...options(), transport: { send } })).code).toBe("deferred");
    expect(send).not.toHaveBeenCalled();
    expect(await getDb().select().from(mailAttempts)).toHaveLength(0);
    expect((await getDb().select().from(notificationDeliveries))[0]).toMatchObject({ state: "pending", firstAttemptAt: null });
  });
  it("defers and refunds an unused reservation when final admission consumes the remaining provider allowance", async () => {
    const g = await group(1);
    let reserved = false; let admissionReached = false;
    const reserve = meter.reserveMailAttempt;
    vi.spyOn(meter, "reserveMailAttempt").mockImplementation(async (...args) => {
      const attempt = await reserve(...args); reserved = true; return attempt;
    });
    const now = () => {
      // claimEnvelope has committed before its next clock read in the final
      // admission transaction. No provider handoff has occurred at this point.
      if (reserved && !admissionReached) { admissionReached = true; elapsed = 235_000; }
      return clock;
    };
    const send = vi.fn<Mailer["send"]>();
    const result = await (await worker()).runNotificationWorker({ ...options(), now, transport: { send } });
    expect(admissionReached).toBe(true); expect(send).not.toHaveBeenCalled();
    expect(result.code).toBe("deferred");
    expect(await getDb().select().from(mailAttempts)).toHaveLength(0);
    const [pending] = await getDb().select().from(notificationDeliveries);
    expect(pending).toMatchObject({ state: "pending", attemptCount: 0, firstAttemptAt: null, leaseToken: null });
    const frozen = renderEnvelope({ id: pending.id, searchId: g.searchId, preferenceId: g.preferenceId, batchOn: g.batchOn,
      evaluatedAt: pending.evaluatedAt!, issuedAt: pending.signingIssuedAt!, keyVersion: pending.signingKeyVersion!,
      counts: pending.counts!, reminders: pending.reminders, digest: pending.digest, origin: "https://realti.example" });
    const [originalStep] = await getDb().select().from(steps).where(eq(steps.id, g.opportunities[0].stepId!));
    const [newStep] = await getDb().insert(steps).values({ planId: originalStep.planId, title: "PRIVATE-NEW-STEP-CANARY", reason: "PRIVATE-NEW-REASON-CANARY", domain: "general", ownerRole: "buyer", sourceKind: "manual", dueOn: originalStep.dueOn }).returning();
    g.opportunities.push({ ...g.opportunities[0], stepId: newStep.id,
      fingerprint: createHash("sha256").update(JSON.stringify([newStep.id, newStep.dueOn, newStep.status])).digest("hex") });
    clock = new Date(clock.getTime() + 60_000); vi.setSystemTime(clock);
    reserved = false; elapsed = 0;
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0][0]).toMatchObject(frozen);
    expect(send.mock.calls[0][0].text).toContain("Due today in your Plan: 1 steps");
    expect((await getDb().select().from(notificationDeliveries))[0]).toMatchObject({ signingIssuedAt: pending.signingIssuedAt, signingKeyVersion: pending.signingKeyVersion, counts: pending.counts, fingerprint: pending.fingerprint, attemptCount: 1 });
    expect(await getDb().select().from(mailAttempts)).toHaveLength(1);
    await (await worker()).runNotificationWorker({ ...options(), transport: { send } });
    expect(send).toHaveBeenCalledTimes(1); expect(await getDb().select().from(notificationDeliveries)).toHaveLength(1);
  });
  it.each([{ used: 224_999, sends: 1, code: "ok" }, { used: 225_000, sends: 0, code: "deferred" }])("admits a first attempt only with strictly more than 15 seconds remaining ($used ms used)", async ({ used, sends, code }) => {
    const g = await group(1);
    await queueDailyEnvelope(g, { evaluate: policy.evaluateReminder, now: () => clock });
    await getDb().update(notificationRuntime).set({ cursor: scanComplete, batchOn: g.batchOn });
    let reads = 0;
    const send = vi.fn<Mailer["send"]>();
    expect((await (await worker()).runNotificationWorker({ ...options(), elapsed: () => reads++ === 0 ? 0 : used, transport: { send } })).code).toBe(code);
    expect(policy.readReminderGroup).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(sends);
    expect(await getDb().select().from(mailAttempts)).toHaveLength(sends);
  });
  it("propagates database errors during claim rather than reporting a closed configuration", async () => {
    const failure = new Error("synthetic database unavailable");
    vi.spyOn(foundation, "claimNotificationRun").mockRejectedValueOnce(failure);
    await expect((await worker()).runNotificationWorker(options())).rejects.toBe(failure);
  });
  it("falls back to reminders after a group error, sends other groups and defers without consuming digest keys", async () => {
    const a = await group(), b = await group();
    const [failed] = [a, b].sort((left, right) => left.preferenceId.localeCompare(right.preferenceId));
    const queued = vi.spyOn(foundation, "queueDailyEnvelope");
    const send = vi.fn<Mailer["send"]>();
    policy.readReminderGroup.mockRejectedValueOnce(new Error("synthetic group database unavailable"));
    await expect((await worker()).runNotificationWorker({ ...options(), transport: { send } }))
      .resolves.toMatchObject({ code: "deferred", groups: 2, accepted: 2, attempts: 2 });
    expect(queued).toHaveBeenCalledWith(expect.objectContaining({ searchId: failed.searchId, userId: failed.userId, includeDigest: false }), expect.anything());
    expect(policy.readReminderGroup.mock.calls.map(call => call[1])).toEqual([
      failed.preferenceId, failed.preferenceId, failed === a ? b.preferenceId : a.preferenceId,
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await getDb().select().from(mailAttempts)).toHaveLength(2);
    expect(await getDb().select().from(notificationDigestItems)).toEqual([]);
    expect((await getDb().select().from(notificationRuntime))[0]).toMatchObject({ cursor: null, lastSuccessAt: null, leaseToken: null });
  });
  it("awaits the authenticated worker and returns only counts and status with private no-store", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-cron-token");
    let release!: (value: Awaited<ReturnType<typeof import("../../lib/notifications/worker")["runNotificationWorker"]>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof import("../../lib/notifications/worker")["runNotificationWorker"]>>>(yes => { release = yes; });
    const called = vi.spyOn(await worker(), "runNotificationWorker").mockReturnValueOnce(pending);
    let finished = false;
    const response = (await route()).GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-cron-token" } })).then(value => { finished = true; return value; });
    await vi.waitFor(() => expect(called).toHaveBeenCalledTimes(1)); expect(finished).toBe(false);
    const result = { code: "ok" as const, groups: 2, firstAttempts: 2, attempts: 2, accepted: 2 };
    release(result); const reply = await response;
    expect(await reply.json()).toEqual(result); expect(reply.headers.get("cache-control")).toBe("private, no-store");
    called.mockRejectedValueOnce(new Error("PRIVATE-PROVIDER-ERROR-CANARY"));
    const failed = await (await route()).GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-cron-token" } }));
    expect(failed.status).toBe(500); expect(await failed.json()).toEqual({ code: "retry" });
  });
  it("logs an unexpected worker failure through the structured logger with only safe error class and code", async () => {
    vi.stubEnv("CRON_SECRET", "synthetic-cron-token");
    const raw = Object.assign(new TypeError("PRIVATE-STEP-CANARY owner@example.com Bearer PRIVATE-TOKEN"), { code: "ECONNRESET", cause: new Error("PRIVATE-CAUSE-CANARY"), recipient: "private@example.com" });
    vi.spyOn(await worker(), "runNotificationWorker").mockRejectedValueOnce(raw);
    const monitored = vi.spyOn(capture, "captureError").mockResolvedValue();
    const lines: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation(chunk => { lines.push(String(chunk)); return true; });
    const response = await (await route()).GET(new Request("https://realti.example/api/cron/notifications", { headers: { authorization: "Bearer synthetic-cron-token" } }));
    expect(response.status).toBe(500); expect(await response.json()).toEqual({ code: "retry" });
    const events = lines.map(line => JSON.parse(line)).filter(event => event.event === "notification.failed");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: "notification.failed", code: "ECONNRESET", error: { nodes: [{ type: "TypeError", code: "ECONNRESET", stack: [] }] } });
    expect(monitored).toHaveBeenCalledWith({ name: "TypeError", code: "ECONNRESET" }, expect.anything());
    expect(JSON.stringify([events, monitored.mock.calls])).not.toMatch(/PRIVATE-|owner@example|private@example/);
  });
  it("configures only the specified daily production Cron", async () => {
    expect(JSON.parse(await readFile("vercel.json", "utf8"))).toEqual(expect.objectContaining({ crons: expect.arrayContaining([{ path: "/api/cron/data-rights", schedule: "0 13 * * *" }, { path: "/api/cron/notifications", schedule: "0 12 * * *" }]) }));
  });
});
