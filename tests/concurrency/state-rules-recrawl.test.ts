// Only the lead-allocated, guarded disposable PostgreSQL fixture is used.
// This file starts no service and never reads an unguarded DATABASE_URL.
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runSourceRecrawlBatch, type SourceRecrawlResult } from "../../lib/state-rules/recrawl";
import { beginRecrawlAttempt, finishRecrawlAttempt } from "../../lib/state-rules/recrawl-attempts";
import { ingestSource, registerSource } from "../../lib/state-rules/sources";
import type { FetchResult, IngestionResult, Preflight, Source, SourceIngestor } from "../../lib/state-rules/source-types";
import { createHardeningPool } from "./postgres";

let pool: Pool, observer: PoolClient, blocker: PoolClient, first: PoolClient, second: PoolClient, third: PoolClient;
let firstPid: number, secondPid: number, observerPid: number, blockerPid: number;
let sequence = 0, now: Date, prefix: string;
const running = new Set<Promise<unknown>>(), releases = new Set<() => void>();
const env = { RULES_LIVE_ENABLED: "true", FIRECRAWL_API_KEY: "fixture-never-used", RULES_FIRECRAWL_CREDIT_CAP: "1000" };
const scheduledDate = "2027-07-01";
const preflight: Preflight = async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" });

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  releases.add(resolve);
  return { promise, resolve };
}
function track<T>(promise: Promise<T>): Promise<T> {
  running.add(promise);
  void promise.catch(() => undefined);
  return promise;
}
async function enteredBeforeFinish(signal: Promise<void>, work: Promise<unknown>) {
  await Promise.race([signal, work.then(() => { throw new Error("command_completed_without_expected_provider_barrier"); })]);
}
function evidence(source: Source, at = now, credits: number | null = 1): FetchResult {
  return { ok: true, evidence: { text: `Synthetic permitted evidence for ${source.sourceId}.\n`, finalUrl: source.canonicalUrl,
    retrievedAt: at.toISOString(), providerVersion: "local-race", parserVersion: "local-race", statusCode: 200,
    contentType: "text/html", numPages: null, totalPages: null, pages: [], credits } };
}
async function source(label: string) {
  const sourceId = `${prefix}-${label}`;
  const value: Source = { sourceId, canonicalUrl: `https://agency.example.gov/${sourceId}`, allowedHost: "agency.example.gov", allowedPath: `/${sourceId}`,
    publisher: "Synthetic public agency", permissionNotes: "Disposable race fixture; no real provider.", rights: "public_government", maxPdfPages: 1, intervalDays: 30 };
  await registerSource(observer, value);
  // June 30 success cannot satisfy the additional July 1 obligation.
  await observer.query("UPDATE rule_sources SET last_success_at=$2,next_due_at=$3,health='healthy' WHERE source_id=$1", [sourceId, new Date("2027-06-30T12:00:00Z"), new Date("2027-07-30T23:59:59Z")]);
  return value;
}
function ingest(client: PoolClient, value: Source, ingestor: SourceIngestor, key = `admin:${crypto.randomUUID()}`, at = now, before = preflight) {
  return ingestSource(client, value.sourceId, { now: at, env, ingestor, preflight: before, idempotencyKey: key });
}
function batch(client: PoolClient, ingestor: SourceIngestor, at = now) {
  return runSourceRecrawlBatch(client, { now: at, env, ingestor, preflight });
}
function heldProvider(result?: FetchResult) {
  const entered = latch(), release = latch();
  const calls: string[] = [];
  const ingestor: SourceIngestor = { kind: "memory", async fetch(value) {
    calls.push(value.sourceId); entered.resolve(); await release.promise;
    return result ?? evidence(value);
  } };
  return { ingestor, entered: entered.promise, release: release.resolve, calls };
}
async function lockedClients(pids: number[]) {
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    const rows = (await observer.query<{ pid: number; wait_event_type: string | null; blockers: number[]; query: string }>(
      "SELECT pid,wait_event_type,pg_blocking_pids(pid) AS blockers,query FROM pg_stat_activity WHERE pid=ANY($1::int[])", [pids],
    )).rows;
    if (rows.length === pids.length && rows.every(row => row.wait_event_type === "Lock" && row.blockers.includes(blockerPid) && /pg_advisory_xact_lock\(104,37\)/.test(row.query))) return;
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  throw new Error("actual_ingestion_advisory_lock_wait_not_observed");
}
async function heldLock() {
  await blocker.query("BEGIN");
  await blocker.query("SELECT pg_advisory_xact_lock(104,37)");
}
async function usageFor(value: Source) {
  return (await observer.query("SELECT u.reserved_credits,u.actual_credits,u.settled_at FROM rule_usage u JOIN rule_jobs j ON j.id=u.job_id WHERE j.source_id=$1 ORDER BY u.reserved_at,u.id", [value.sourceId])).rows;
}

describe("docs/specs/state-rules.md · RLT-39 PostgreSQL duplicate and lease races", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    observer = await pool.connect(); blocker = await pool.connect(); first = await pool.connect(); second = await pool.connect(); third = await pool.connect();
    expect((await observer.query("SHOW server_version_num")).rows[0].server_version_num).toMatch(/^17/);
    await migrate(drizzle(observer), { migrationsFolder: "./drizzle" });
    firstPid = (await first.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    secondPid = (await second.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    observerPid = (await observer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    blockerPid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    expect(new Set([firstPid, secondPid, observerPid, blockerPid]).size).toBe(4);
  });
  beforeEach(async () => {
    sequence++;
    now = new Date(new Date("2027-07-01T00:07:00Z").getTime() + sequence * 3_600_000);
    // All existing sources are already checked for this UTC day. New fixture
    // IDs sort first; immutable packs, snapshots and versions are never reset.
    await observer.query("UPDATE rule_sources SET last_success_at=$1,next_due_at=$2,health='healthy'", [now, new Date("2027-08-01T23:59:59Z")]);
    await observer.query("DELETE FROM rule_usage WHERE job_id IN (SELECT id FROM rule_jobs WHERE job_type IN ('ingest','rule_source_scan','rule_source_batch','rule_source_recrawl'))");
    await observer.query("DELETE FROM rule_jobs WHERE job_type IN ('ingest','rule_source_scan','rule_source_batch','rule_source_recrawl')");
    const oldest = (await observer.query<{ source_id: string | null }>("SELECT min(source_id) AS source_id FROM rule_sources WHERE source_id LIKE '000-rlt39-%'")).rows[0].source_id;
    const index = oldest ? Number(/^000-rlt39-(\d{4})-/.exec(oldest)![1]) - 1 : 9999;
    if (index < 0) throw new Error("disposable_fixture_ordering_space_exhausted");
    prefix = `000-rlt39-${String(index).padStart(4, "0")}-${crypto.randomUUID()}`;
    running.clear(); releases.clear();
  });
  afterEach(async () => {
    for (const release of releases) release();
    await blocker?.query("ROLLBACK");
    await observer?.query("ROLLBACK");
    await Promise.allSettled([...running]);
    for (const client of [first, second, third]) await client?.query("ROLLBACK");
  });
  afterAll(async () => {
    for (const client of [first, second, third, blocker, observer]) client?.release();
    await pool?.end();
  });

  it("duplicate simultaneous batch invocations commit one source/date attempt, reservation and fetch", async () => {
    const value = await source("only"), provider = heldProvider();
    await heldLock();
    const a = track(batch(first, provider.ingestor)), b = track(batch(second, provider.ingestor));
    try {
      await lockedClients([firstPid, secondPid]);
      await blocker.query("COMMIT");
      await enteredBeforeFinish(provider.entered, Promise.all([a, b]));
      expect((await Promise.race([a, b])).code).toBe("busy");
      expect(provider.calls).toEqual([value.sourceId]);
      expect(await usageFor(value)).toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
    } finally { provider.release(); }
    const results = await Promise.all([a, b]);
    expect(results.map(row => row.code).sort()).toEqual(["busy", "ok"]);
    expect(results.reduce((count, row) => count + row.succeeded, 0)).toBe(1);
    expect((await observer.query("SELECT id FROM rule_jobs WHERE job_type='rule_source_recrawl' AND idempotency_key=$1", [`${value.sourceId}:${scheduledDate}`])).rows).toHaveLength(1);
    expect((await observer.query("SELECT id FROM rule_jobs WHERE job_type='ingest' AND source_id=$1", [value.sourceId])).rows).toHaveLength(1);
    expect(await batch(third, provider.ingestor)).toMatchObject({ code: "busy", attempted: 0 });
    expect(provider.calls).toHaveLength(1);
  });

  it.each(["scheduler", "admin"] as const)("an overlapping %s-first source check shares one provider lease across admin and scheduler", async winner => {
    const value = await source("only"), provider = heldProvider();
    const active = track<SourceRecrawlResult | IngestionResult>(winner === "scheduler" ? batch(first, provider.ingestor) : ingest(first, value, provider.ingestor));
    try {
      await enteredBeforeFinish(provider.entered, active);
      const denied = winner === "scheduler" ? await ingest(second, value, provider.ingestor) : await batch(second, provider.ingestor);
      if (winner === "scheduler") expect(denied).toMatchObject({ status: "postponed", code: "billing_or_job_pending" });
      else expect(denied).toMatchObject({ code: "ok", attempted: 1, succeeded: 0, postponed: 1 });
      expect(provider.calls).toEqual([value.sourceId]);
      expect(await usageFor(value)).toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
    } finally { provider.release(); }
    await active;
    expect(provider.calls).toHaveLength(1);
    expect(await usageFor(value)).toHaveLength(1);
  });

  it("a scheduler and an admin hold the two global provider slots while a third connection is postponed", async () => {
    const scheduled = await source("a-scheduled"), admin = await source("b-admin"), waiting = await source("c-waiting");
    const scheduledProvider = heldProvider(), adminProvider = heldProvider();
    const work = track(batch(first, scheduledProvider.ingestor));
    await enteredBeforeFinish(scheduledProvider.entered, work);
    const direct = track(ingest(second, admin, adminProvider.ingestor));
    try {
      await enteredBeforeFinish(adminProvider.entered, direct);
      const forbiddenCalls: string[] = [];
      const result = await ingest(third, waiting, { kind: "memory", async fetch(value) { forbiddenCalls.push(value.sourceId); return evidence(value); } });
      expect(result).toMatchObject({ status: "postponed", code: "concurrency_limited" });
      expect(forbiddenCalls).toEqual([]);
      expect((await observer.query("SELECT source_id FROM rule_jobs WHERE job_type='ingest' AND state='leased' AND started_at IS NOT NULL AND lease_until>$1 ORDER BY source_id", [now])).rows)
        .toEqual([{ source_id: scheduled.sourceId }, { source_id: admin.sourceId }]);
      expect(await usageFor(waiting)).toEqual([{ reserved_credits: 2, actual_credits: 0, settled_at: now }]);
    } finally { scheduledProvider.release(); adminProvider.release(); }
    await Promise.all([work, direct]);
    expect(scheduledProvider.calls).toEqual([scheduled.sourceId]);
    expect(adminProvider.calls).toEqual([admin.sourceId]);
  });

  it("concurrent admin and scheduled-child admissions can claim only the eighth start in a rolling minute", async () => {
    const calls: string[] = [];
    const provider: SourceIngestor = { kind: "memory", async fetch(value) { calls.push(value.sourceId); return evidence(value); } };
    for (let index = 0; index < 7; index++) expect(await ingest(first, await source(`prior-${index}`), provider)).toMatchObject({ status: "success" });
    const admin = await source("race-admin"), scheduled = await source("race-scheduled");
    const parent = await beginRecrawlAttempt(second, scheduled.sourceId, scheduledDate, now);
    if (!parent) throw new Error("scheduled_parent_missing");
    const entered = latch(), release = latch(); let preflights = 0;
    const staged: Preflight = async value => { if (++preflights === 2) entered.resolve(); await release.promise; return preflight(value); };
    const a = track(ingest(first, admin, provider, undefined, now, staged));
    const b = track(ingest(second, scheduled, provider, parent.key, now, staged));
    await enteredBeforeFinish(entered.promise, Promise.all([a, b]));
    await heldLock();
    release.resolve();
    try { await lockedClients([firstPid, secondPid]); }
    finally { await blocker.query("COMMIT"); }
    const results = await Promise.all([a, b]);
    expect(results.filter(row => row.status === "success")).toHaveLength(1);
    expect(results.filter(row => row.code === "rate_limited")).toHaveLength(1);
    expect(calls).toHaveLength(8);
    expect((await observer.query("SELECT id FROM rule_jobs WHERE job_type='ingest' AND started_at>$1", [new Date(now.getTime() - 60_000)])).rows).toHaveLength(8);
    expect(await finishRecrawlAttempt(second, parent, results[1].code ?? null, now)).toBe(true);
  });

  it("an expired worker cannot commit paid evidence or overwrite a recovered scan lease", async () => {
    const value = await source("expired"), calls: string[] = [];
    const entered = latch(), released = latch();
    const provider: SourceIngestor = { kind: "memory", async fetch(actual) {
      calls.push(actual.sourceId); entered.resolve(); await released.promise; return evidence(actual, now, null);
    } };
    const old = track(batch(first, provider));
    await enteredBeforeFinish(entered.promise, old);
    const later = new Date(now.getTime() + 3_600_000);
    const recovered = await batch(second, { kind: "memory", async fetch() { throw new Error("unknown_billing_must_not_refetch"); } }, later);
    expect(recovered).toMatchObject({ code: "ok", attempted: 0 });
    const scan = (await observer.query("SELECT row_to_json(j) AS row FROM rule_jobs j WHERE job_type='rule_source_scan' AND idempotency_key='inventory'")).rows[0].row;
    const parent = (await observer.query("SELECT row_to_json(j) AS row FROM rule_jobs j WHERE job_type='rule_source_recrawl' AND source_id=$1", [value.sourceId])).rows[0].row;
    expect((await observer.query("SELECT state,error_code FROM rule_jobs WHERE job_type='ingest' AND source_id=$1", [value.sourceId])).rows).toEqual([{ state: "failed", error_code: "lease_expired" }]);
    released.resolve();
    expect(await old).toMatchObject({ code: "retry" });
    expect((await observer.query("SELECT row_to_json(j) AS row FROM rule_jobs j WHERE job_type='rule_source_scan' AND idempotency_key='inventory'")).rows[0].row).toEqual(scan);
    expect((await observer.query("SELECT row_to_json(j) AS row FROM rule_jobs j WHERE job_type='rule_source_recrawl' AND source_id=$1", [value.sourceId])).rows[0].row).toEqual(parent);
    expect((await observer.query("SELECT id FROM rule_source_observations WHERE source_id=$1 AND status='success'", [value.sourceId])).rows).toHaveLength(0);
    expect((await observer.query("SELECT hash FROM rule_source_snapshots WHERE source_id=$1", [value.sourceId])).rows).toHaveLength(0);
    expect(await usageFor(value)).toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
    expect(calls).toEqual([value.sourceId]);
  });

  it("unknown billing prevents both batch replay and a new admin nonce from reserving or fetching again", async () => {
    const value = await source("uncertain"), calls: string[] = [];
    const provider: SourceIngestor = { kind: "memory", async fetch(actual) { calls.push(actual.sourceId); return { ok: false, code: "provider_unavailable", credits: null }; } };
    expect(await batch(first, provider)).toMatchObject({ code: "ok", attempted: 1, failed: 1 });
    const before = await usageFor(value);
    expect(before).toEqual([{ reserved_credits: 2, actual_credits: null, settled_at: null }]);
    expect(await batch(second, provider)).toMatchObject({ code: "busy", attempted: 0 });
    const later = new Date(now.getTime() + 3_600_000);
    expect(await batch(second, provider, later)).toMatchObject({ code: "ok", attempted: 0 });
    expect(await ingest(third, value, provider, undefined, later)).toMatchObject({ status: "postponed", code: "billing_cooldown" });
    expect(await usageFor(value)).toEqual(before);
    expect(calls).toEqual([value.sourceId]);
  });
});
