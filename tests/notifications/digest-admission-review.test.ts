vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { homes, mailAttempts, notificationDeliveries, notificationDigestItems, notificationPreferences, notificationRuntime, searchChanges } from "../../lib/db/schema";
import * as meter from "../../lib/email/meter";
import * as sources from "../../lib/notifications/digest-sources";
import { queueDailyEnvelope, dispatchEnvelope } from "../../lib/notifications/envelopes";
import { evaluateDigest } from "../../lib/notifications/digest";
import { reconcileDigestAccess } from "../../lib/notifications/digest-access";
import { savePreferences } from "../../lib/notifications/preferences";
import { resetApp } from "../helpers/db";
import { datedReminderFixture } from "./reminder-fixtures";
import { selectedRuntime } from "./fixtures";

const began = new Date("2026-11-16T12:00:00Z"), weekly = new Date("2026-11-30T12:00:00Z");
describe("docs/specs/notifications.md: Part 2 admission and core-mail isolation", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(began); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });
  async function fixture() {
    const { mailer } = await resetApp(); const f = await datedReminderFixture(1, "admission-review@example.invalid", "2026-11-30");
    await f.db.insert(notificationRuntime).values({ id: 1, senderOrigin: "https://realti.example", projectId: "prj_test", captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2026-11-15T00:00:00Z") });
    vi.setSystemTime(new Date(began.getTime() + 1));
    await savePreferences(f.owner.id, f.searchId, { reminders: false, digest: true, copies: false });
    await reconcileDigestAccess(f.owner.id, f.searchId);
    const [home] = await f.db.insert(homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://listing.example.invalid/admission", canonicalUrl: "https://listing.example.invalid/admission", savedByUserId: f.owner.id }).returning();
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.added", homeId: home.id, originId: home.id, captureGeneration: 1, occurredAt: new Date("2026-11-25T12:00:00Z") });
    vi.setSystemTime(weekly);
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-admission-webhook"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.invalid");
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS", "123 Fictional Test Avenue, Test City, ZZ 00000");
    const deps = { now: () => new Date(), transport: mailer, digestLifecycle: true,
      evaluate: (tx: Parameters<typeof evaluateDigest>[0], opportunity: Parameters<typeof evaluateDigest>[1]) => evaluateDigest(tx, opportunity, new Date()) };
    const input = { searchId: f.searchId, userId: f.owner.id, batchOn: "2026-11-30", opportunities: [], includeDigest: true };
    return { ...f, mailer, deps, input };
  }
  it("refunds a failed pre-HTTP admission without marking the attempt unknown or consuming digest keys", async () => {
    const f = await fixture(); const envelope = await queueDailyEnvelope(f.input, f.deps); const run = await selectedRuntime();
    let reserved = false, rejected = false; const original = meter.reserveMailAttempt;
    vi.spyOn(meter, "reserveMailAttempt").mockImplementation(async (...args) => { const row = await original(...args); reserved = true; return row; });
    const deps = { ...f.deps, now: () => { if (reserved && !rejected) { rejected = true; throw Object.assign(new Error("PRIVATE-ADMISSION-SQL"), { code: "55P03" }); } return new Date(); } };
    expect(await dispatchEnvelope(envelope!.id, run, deps)).toBe("pending");
    expect(rejected).toBe(true); expect(f.mailer.sent).toHaveLength(0);
    expect(await f.db.select().from(mailAttempts)).toHaveLength(0);
    expect(await f.db.select().from(notificationDigestItems)).toMatchObject([{ outcome: "selected", attemptedAt: null }]);
    expect(await f.db.select().from(notificationDeliveries)).toMatchObject([{ state: "pending", attemptCount: 0, firstAttemptAt: null }]);
  });
  it("finishes digest scanning before acquiring the shared runtime row used by sign-in and other core mail", async () => {
    const f = await fixture(); const order: string[] = []; const originalRuntime = meter.lockMailRuntime, originalSources = sources.readDigestCandidates;
    vi.spyOn(meter, "lockMailRuntime").mockImplementation(async (...args) => { order.push("runtime"); return originalRuntime(...args); });
    vi.spyOn(sources, "readDigestCandidates").mockImplementation(async (...args) => { order.push("scan"); return originalSources(...args); });
    expect(await queueDailyEnvelope(f.input, f.deps)).not.toBeNull();
    expect(order).toContain("scan"); expect(order).toContain("runtime");
    expect(order.indexOf("runtime")).toBeGreaterThan(order.lastIndexOf("scan"));
  });
  it("sends the still-visible selected subset and releases only the hidden unsigned key", async () => {
    const f = await fixture();
    const [hidden] = await f.db.insert(homes).values({ searchId: f.searchId, source: "other", sourceUrl: "https://listing.example.invalid/hidden", canonicalUrl: "https://listing.example.invalid/hidden", savedByUserId: f.owner.id }).returning();
    await f.db.insert(searchChanges).values({ searchId: f.searchId, kind: "home.added", homeId: hidden.id, originId: hidden.id, captureGeneration: 1, occurredAt: new Date("2026-11-26T12:00:00Z") });
    const envelope = await queueDailyEnvelope(f.input, f.deps);
    expect(envelope?.counts?.digest?.homes).toBe(2);
    await f.db.delete(homes).where(eq(homes.id, hidden.id));
    expect(await dispatchEnvelope(envelope!.id, await selectedRuntime(), f.deps)).toBe("accepted");
    expect(f.mailer.sent).toHaveLength(1);
    expect(await f.db.select().from(notificationDigestItems)).toMatchObject([{ outcome: "accepted" }]);
    expect(await f.db.select().from(notificationDigestItems)).toHaveLength(1);
    expect((await f.db.select().from(notificationDeliveries))[0].counts?.digest?.homes).toBe(1);
  });
  it("discards prepared digest counts if consent changes before the runtime lock", async () => {
    const f = await fixture(); const original = meter.lockMailRuntime; let changed = false;
    vi.spyOn(meter, "lockMailRuntime").mockImplementation(async tx => {
      if (!changed) { changed = true; await tx.update(notificationPreferences).set({ digest: false, revision: 2 }).where(eq(notificationPreferences.userId, f.owner.id)); }
      return original(tx);
    });
    expect(await queueDailyEnvelope(f.input, f.deps)).toBeNull();
    expect(changed).toBe(true);
    expect(await f.db.select().from(notificationDeliveries)).toEqual([]);
    expect(await f.db.select().from(notificationDigestItems)).toEqual([]);
  });

});
