vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notificationDeliveries, notificationRuntime, planEvents, plans, steps } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { savePreferences } from "../../lib/notifications/preferences";
import { insertUser, resetApp } from "../helpers/db";

const now = new Date(); now.setUTCHours(12, 0, 0, 0);
const derivation = { countsFromOn: null, countsFromKey: null, periodDays: null, dayBasis: null, countingConvention: null };
describe("docs/specs/notifications.md", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  it("three visible due Steps produce one daily owner email", async () => {
    const { db, mailer } = await resetApp();
    const buyer = await insertUser("reminder-owner@example.com");
    const search = await createSearch(buyer.id, "PRIVATE-HOUSEHOLD-CANARY");
    if (!search.ok) throw new Error("fixture search");
    await savePreferences(buyer.id, search.searchId, { reminders: true, digest: false, copies: false });
    const [plan] = await db.select().from(plans).where(eq(plans.searchId, search.searchId));
    const rows = await db.insert(steps).values(Array.from({ length: 3 }, () => ({ planId: plan.id, title: "PRIVATE-STEP-CANARY", reason: "PRIVATE-REASON-CANARY", domain: "general", ownerRole: "buyer", sourceKind: "manual", dueOn: now.toISOString().slice(0, 10) }))).returning();
    await db.insert(planEvents).values(rows.map(step => ({ planId: plan.id, stepId: step.id, actorUserId: buyer.id, actorRole: "buyer", event: "step.date_changed" as const, createdAt: new Date(now.getTime() - 86400000), payload: { contextKey: "household", semanticKey: "manual", fields: ["dueOn"], newDate: step.dueOn, newDerivation: derivation } })));
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-webhook-secret");
    vi.stubEnv("EMAIL_FROM", "Realti <sender@example.com>"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
    await db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", generation: 1 });
    const { runNotificationWorker } = await import("../../lib/notifications/worker");
    await runNotificationWorker({ transport: mailer, now: () => new Date() });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: buyer.email, subject: "Realti: Plan reminders" });
    expect(mailer.sent[0].text).toContain("Due today in your Plan: 3 steps");
    expect(mailer.sent[0].html).toContain("Due today in your Plan: 3 steps");
    expect(JSON.stringify(mailer.sent)).not.toContain("PRIVATE-");
    expect(await db.select().from(notificationDeliveries)).toHaveLength(1);
  });
});
