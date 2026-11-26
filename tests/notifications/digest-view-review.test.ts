import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { deals, homes, memberships, notificationPreferences, notificationRuntime, participants, plans, searchChanges, steps } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { getDigestView } from "../../lib/notifications/digest-view";
import { generationEvidence } from "../../lib/plans/evidence";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

const now = new Date("2026-11-27T12:00:00Z"), occurredAt = new Date("2026-11-26T12:00:00Z");
let original: AppDatabase;
async function fixture() {
  const db = getDb(), owner = await insertUser("digest-review-owner@example.com"), lender = await insertUser("digest-review-lender@example.com");
  const search = await createSearch(owner.id, "PRIVATE-SEARCH-CANARY"); if (!search.ok) throw new Error("fixture search failed");
  await db.update(memberships).set({ createdAt: new Date("2026-09-01Z") }).where(eq(memberships.searchId, search.searchId));
  const [plan] = await db.select().from(plans).where(eq(plans.searchId, search.searchId));
  const [initial] = await db.insert(homes).values({ searchId: search.searchId, source: "other", sourceUrl: "https://example.com/review", canonicalUrl: "https://example.com/review",
    savedByUserId: owner.id, addressLine: "1 Fixture St", city: "Philadelphia", state: "PA", zip: "19107" }).returning();
  const [home] = await db.update(homes).set({ jurisdictionAddressKey: addressKey(initial), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia",
    jurisdictionLookup: { ...newLookup(now.getTime()), status: "partial", resolvedAt: now.toISOString() } }).where(eq(homes.id, initial.id)).returning();
  const [deal] = await db.insert(deals).values({ planId: plan.id, homeId: home.id, status: "under_contract", effectiveOn: "2026-10-01", createdByUserId: owner.id,
    homeSnapshot: { addressLine: home.addressLine, city: home.city, state: home.state, zip: home.zip } }).returning();
  await db.insert(participants).values({ dealId: deal.id, userId: lender.id, role: "lender", createdAt: new Date("2026-10-01Z") });
  await db.insert(notificationRuntime).values({ id: 1, captureProtocol: 1, captureGeneration: 1, captureStartedAt: new Date("2026-10-01Z") });
  const rows = await db.insert(steps).values(Array.from({ length: 8 }, (_, index) => ({ planId: plan.id, dealId: deal.id, title: `Review financing ${index}`,
    reason: "PRIVATE-REASON", domain: "financing", ownerRole: "lender", sourceKind: "state_rule", sourceRuleKey: "PA.fixture.digest", sourceRuleVersion: "1", sourceUrl: "https://example.com/rule", sourceQuote: "Fixture public rule" }))).returning();
  const journal = async (ids: string[]) => db.insert(searchChanges).values(ids.map(id => ({ searchId: search.searchId, stepId: id, kind: "step.created", originId: id, captureGeneration: 1, occurredAt })));
  return { db, owner, lender, searchId: search.searchId, rows, journal };
}

async function measure<T>(work: () => Promise<T>) {
  let repeatable = false;
  const queries: { query: string; repeatable: boolean }[] = [];
  const logged = drizzle((original as unknown as { $client: PGlite }).$client, { schema,
    logger: { logQuery(query) { queries.push({ query, repeatable }); } } }) as unknown as AppDatabase;
  const transaction = logged.transaction.bind(logged);
  vi.spyOn(logged, "transaction").mockImplementation((async (callback, options) => transaction(async tx => {
    const previous = repeatable; repeatable = options?.isolationLevel === "repeatable read";
    try { return await callback(tx); } finally { repeatable = previous; }
  }, options)) as typeof logged.transaction);
  setTestDb(logged);
  try { return { result: await work(), queries }; } finally { setTestDb(original); }
}

describe("docs/specs/notifications.md — request-scoped feed reads (review M4/M5)", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
    original = (await resetApp()).db;
  });
  afterEach(() => { setTestDb(original); vi.restoreAllMocks(); vi.useRealTimers(); });

  it("loads public rule evidence once per state per feed request as visible Step details grow", async () => {
    const f = await fixture(); await f.journal([f.rows[0].id]);
    const evidence = vi.spyOn(generationEvidence, "load");
    const first = await measure(() => getDigestView(f.lender.id, f.searchId, { now }));
    expect(first.result?.feed.windows[0].counts.steps).toBe(1); expect(evidence).toHaveBeenCalledTimes(1);
    const evidenceQueries = (queries: typeof first.queries) => queries.filter(row => /\bfrom\s+"?state_pack_releases"?\b/i.test(row.query));
    expect(evidenceQueries(first.queries)).toHaveLength(1);
    await f.journal(f.rows.slice(1).map(row => row.id)); evidence.mockClear();
    const expanded = await measure(() => getDigestView(f.lender.id, f.searchId, { now }));
    expect(expanded.result?.feed.windows[0].counts.steps).toBe(8);
    expect(evidence).toHaveBeenCalledTimes(1);
    expect(evidenceQueries(expanded.queries)).toHaveLength(1);
  });

  it("persists initial access tracking before the feed snapshot and performs no DML in repeatable read", async () => {
    const f = await fixture(); await f.journal([f.rows[0].id]);
    expect(await original.select().from(notificationPreferences)).toEqual([]);
    const measured = await measure(() => getDigestView(f.lender.id, f.searchId, { now }));
    expect(measured.result?.feed.status).toBe("ready"); expect(measured.result?.feed.windows[0].counts.steps).toBe(1);
    const writes = measured.queries.filter(row => /^\s*(insert|update|delete)\b/i.test(row.query));
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.filter(row => row.repeatable)).toEqual([]);
    const [pref] = await original.select().from(notificationPreferences);
    expect(pref).toMatchObject({ userId: f.lender.id, reminders: false, digest: false, copies: false, revision: 0 });
    expect(pref.digestAccessBaseline).not.toBeNull();
  });
});
