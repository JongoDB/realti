vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailAttempts, notificationDeliveries, notificationOpportunities, notificationPreferences, notificationRuntime, planEvents } from "../../lib/db/schema";
import * as reminderPolicy from "../../lib/notifications/reminders";
import { runNotificationWorker } from "../../lib/notifications/worker";
import { savePreferences } from "../../lib/notifications/preferences";
import { transitionStep } from "../../lib/steps/commands";
import { resetApp } from "../helpers/db";
import { datedReminderFixture, emptyDateDerivation } from "./reminder-fixtures";

describe("docs/specs/notifications.md — completed discovery day", () => {
  it("documents that reopen, date confirmation and new opt-in wait for the next discovery day", async () => {
    const spec = (await readFile("docs/specs/notifications.md", "utf8")).replace(/\s+/g, " ");
    expect(spec).toMatch(/After discovery is complete for a batch date, a reopened Step, a newly confirmed date and a new opt-in wait until the next batch date['’]s discovery; they never reopen that completed scan or trigger immediate mail\./);
  });
});


const scanComplete = "ffffffff-ffff-ffff-ffff-ffffffffffff";
const start = new Date("2026-11-25T12:00:00Z");
let clock: Date;
let elapsed: number;
let app: Awaited<ReturnType<typeof resetApp>>;
const at = (value: string) => { clock = new Date(value); vi.setSystemTime(clock); };
const worker = () => runNotificationWorker({ transport: app.mailer, now: () => clock, elapsed: () => elapsed, random: () => 0,
  wait: async ms => { elapsed += ms; at(new Date(clock.getTime() + ms).toISOString()); } });

describe("docs/specs/notifications.md — completed-day changes wait for new discovery", () => {
  beforeEach(async () => {
    clock = new Date(start); elapsed = 0;
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(clock);
    app = await resetApp();
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook-secret");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    await app.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", generation: 1 });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

  it.each(["reopened Step", "newly confirmed date", "new opt-in"] as const)("%s after completed discovery waits until the next batch date without same-day rescanning or mail", async change => {
    const f = await datedReminderFixture(1, "completed-day-owner@example.com", "2026-11-26");
    if (change === "reopened Step") expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "complete")).toMatchObject({ ok: true });
    else if (change === "newly confirmed date") await f.db.delete(planEvents).where(eq(planEvents.stepId, f.steps[0].id));
    else expect(await savePreferences(f.owner.id, f.searchId, { reminders: false, copies: false, digest: false })).toMatchObject({ ok: true });

    expect(await worker()).toMatchObject({ code: "ok", attempts: 0, accepted: 0 });
    const [completed] = await f.db.select().from(notificationRuntime);
    expect(completed).toMatchObject({ batchOn: "2026-11-25", cursor: scanComplete, leaseToken: null });
    expect(app.mailer.sent).toEqual([]);
    expect(await f.db.select().from(notificationOpportunities)).toEqual([]);

    at("2026-11-25T13:00:00Z");
    if (change === "reopened Step") expect(await transitionStep(f.owner.id, f.searchId, f.steps[0].id, "reopen")).toMatchObject({ ok: true });
    else if (change === "newly confirmed date") {
      const step = f.steps[0];
      const source = { kind: step.sourceKind, url: step.sourceUrl, documentId: step.sourceDocumentId, ruleKey: step.sourceRuleKey, ruleVersion: step.sourceRuleVersion };
      await f.db.insert(planEvents).values({ planId: f.plan.id, stepId: step.id, actorUserId: f.owner.id, actorRole: "buyer", event: "step.date_confirmed", createdAt: clock,
        payload: { contextKey: "household", semanticKey: "manual", newDate: step.dueOn, newDerivation: emptyDateDerivation, sourceReferences: { old: source, new: source } } });
    } else expect(await savePreferences(f.owner.id, f.searchId, { reminders: true, copies: false, digest: false })).toMatchObject({ ok: true });

    // The domain change is eligible immediately; only discovery is held until
    // tomorrow. These are real CORE/date/consent reads, not a stubbed policy.
    const [pref] = await f.db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, f.owner.id));
    const eligible = await f.db.transaction(tx => reminderPolicy.readReminderGroup(tx, pref.id, clock));
    expect(eligible?.opportunities).toMatchObject([{ stepId: f.steps[0].id, dueOn: "2026-11-26", lead: 1 }]);
    if (change === "newly confirmed date") {
      const view = await f.db.transaction(tx => reminderPolicy.readReminderStep(tx, f.owner.id, f.searchId, f.steps[0].id, clock));
      expect(view?.evidence?.kind).toBe("confirmed");
    }
    const scan = vi.spyOn(reminderPolicy, "readReminderGroup");
    expect(await worker()).toEqual({ code: "ok", groups: 0, firstAttempts: 0, attempts: 0, accepted: 0 });
    expect(scan).not.toHaveBeenCalled();
    expect((await f.db.select().from(notificationRuntime))[0]).toMatchObject({ batchOn: "2026-11-25", cursor: scanComplete });
    expect(app.mailer.sent).toEqual([]);
    expect(await f.db.select().from(notificationDeliveries)).toEqual([]);
    expect(await f.db.select().from(notificationOpportunities)).toEqual([]);
    expect(await f.db.select().from(mailAttempts)).toEqual([]);

    at("2026-11-26T12:00:00Z");
    expect(await worker()).toMatchObject({ code: "ok", groups: 1, firstAttempts: 1, attempts: 1, accepted: 1 });
    expect(scan).toHaveBeenCalledTimes(1);
    expect(app.mailer.sent).toHaveLength(1);
    expect(app.mailer.sent[0]).toMatchObject({ to: f.owner.email, subject: "Realti: Plan reminders", text: expect.stringContaining("Due today in your Plan: 1 steps") });
    expect(JSON.stringify(app.mailer.sent)).not.toContain("PRIVATE-");
    expect((await f.db.select().from(notificationRuntime))[0]).toMatchObject({ batchOn: "2026-11-26", cursor: scanComplete });
    expect(await f.db.select().from(notificationDeliveries)).toHaveLength(1);
    expect((await f.db.select().from(notificationOpportunities))[0]).toMatchObject({ stepId: f.steps[0].id, dueOn: "2026-11-26", lead: 0, state: "accepted" });
    expect(await f.db.select().from(mailAttempts)).toHaveLength(1);
  });
});
