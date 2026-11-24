vi.mock("../../lib/env-runtime", () => import("../helpers/local-env"));
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { mailAttempts, searches } from "../../lib/db/schema";
import { queueDailyEnvelope, dispatchEnvelope } from "../../lib/notifications/envelopes";
import { notificationAccess, savePreferences } from "../../lib/notifications/preferences";
import { exportOwnNotifications } from "../../lib/notifications/data-rights";
import { resetApp } from "../helpers/db";
import { envelopeFixture, fakeEligibility, selectedRuntime } from "./fixtures";

async function fence(searchId: string) {
  await getDb().update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, searchId));
}

describe("docs/specs/data-rights.md: notifications", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  function sending() {
    vi.stubEnv("VERCEL_ENV", "production"); vi.stubEnv("BETTER_AUTH_URL", "https://realti.example"); vi.stubEnv("VERCEL_PROJECT_ID", "prj_test");
    vi.stubEnv("NOTIFY_SEND_ENABLED", "true"); vi.stubEnv("RESEND_WEBHOOK_SECRET", "synthetic-secret"); vi.stubEnv("EMAIL_REPLY_TO", "support@example.com");
  }

  it("denies selectors, preferences and export with flags off and refuses queued sends after suspension", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    expect(queued).not.toBeNull();
    const run = await selectedRuntime();
    await fence(f.searchId);
    expect(await db.transaction(tx => notificationAccess(tx, f.owner.id, f.searchId))).toBeNull();
    expect(await savePreferences(f.owner.id, f.searchId, { reminders: true, digest: false, copies: false })).toMatchObject({ ok: false, code: "not_found" });
    expect(await exportOwnNotifications(f.owner.id, f.searchId)).toBeNull();
    expect(await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps)).toBeNull();
    sending();
    expect(await dispatchEnvelope(queued!.id, run, deps)).toBe("skipped");
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });

  it("fences the final provider admission after the envelope claim committed, without holding SQL locks over network", async () => {
    const db = getDb();
    const f = await envelopeFixture(1);
    const transport = { send: vi.fn(async () => ({ providerId: "synthetic" })) };
    const deps = { evaluate: fakeEligibility(), transport };
    const queued = await queueDailyEnvelope({ ...f, userId: f.owner.id }, deps);
    const run = await selectedRuntime();
    sending();
    const original = db.transaction.bind(db);
    let calls = 0;
    vi.spyOn(db, "transaction").mockImplementation(async (work, config) => {
      // maintainMail, claimEnvelope, then the last admission before HTTP.
      if (++calls === 3) await fence(f.searchId);
      return original(work, config);
    });
    await dispatchEnvelope(queued!.id, run, deps);
    expect(transport.send).not.toHaveBeenCalled();
    expect(await db.select().from(mailAttempts)).toHaveLength(0);
  });
});
