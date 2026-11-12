import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md — RLT-35 backfill", () => {
  beforeEach(resetApp);
  it("throttles, resumes, and never runs without apply", async () => {
    const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
    const actor = (await insertUser("backfill@example.com")).id;
    const search = await createSearch(actor, "Backfill");
    if (!search.ok) throw new Error("search");
    for (let i = 0; i < 3; i++) await saveHome(actor, search.searchId, { url: `https://example.com/${i}`, facts: { ...publicAddress, addressLine: `${1400+i} John F Kennedy Blvd` } });
    let time = 0;
    const starts: number[] = [];
    const fetchImpl = vi.fn(async () => { starts.push(time); return fixtureFetch()("https://unused.test"); });
    const options = { db: getDb(), fetchImpl, now: () => time, sleep: async (ms: number) => { time += ms; }, lock: { acquire: vi.fn(async () => true), release: vi.fn(async () => {}) } };
    expect(await backfillHomeJurisdictions(options)).toMatchObject({ eligible: 3, maximumRequests: 6 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(options.lock.acquire).not.toHaveBeenCalled();
    const first = await backfillHomeJurisdictions({ ...options, apply: true, limit: 2 });
    expect(first.counts.resolved).toBe(2);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(1000);
    const rest = await backfillHomeJurisdictions({ ...options, apply: true, after: first.cursor });
    expect(rest.counts.resolved).toBe(1);
    const repeat = await backfillHomeJurisdictions({ ...options, apply: true });
    expect(repeat.eligible).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(options.lock.release).toHaveBeenCalledTimes(3);
  });
});

it("stops at 429, releases the lock, and spaces retries as well as separate homes", async () => {
  await resetApp();
  const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
  const actor = (await insertUser("stop@example.com")).id;
  const search = await createSearch(actor, "Stop");
  if (!search.ok) throw new Error("search");
  for (let i = 0; i < 4; i++) await saveHome(actor, search.searchId, { url: `https://example.com/stop/${i}`, facts: { ...publicAddress, addressLine: `${1500+i} Public Blvd` } });
  let time = 0;
  const starts: number[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    starts.push(time);
    return new Response("", { status: starts.length === 1 ? 503 : 429, headers: { "Retry-After": "3600" } });
  });
  const lock = { acquire: vi.fn(async () => true), release: vi.fn(async () => {}) };
  const result = await backfillHomeJurisdictions({ db: getDb(), apply: true, fetchImpl, now: () => time, sleep: async ms => { time += ms; }, random: () => 0, lock });
  expect(result.stopped).toBe("http_429");
  expect(result.cursor).toBeTruthy();
  expect(result.counts.unavailable).toBe(1);
  expect(starts).toHaveLength(2);
  expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(1000);
  expect(lock.release).toHaveBeenCalledOnce();
});

it("stops after three transient failures and honors the single-run lock", async () => {
  await resetApp();
  const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
  const actor = (await insertUser("failures@example.com")).id;
  const search = await createSearch(actor, "Failures");
  if (!search.ok) throw new Error("search");
  for (let i = 0; i < 4; i++) await saveHome(actor, search.searchId, { url: `https://example.com/failure/${i}`, facts: { ...publicAddress, addressLine: `${1500+i} Public Blvd` } });
  let time = 0;
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 500 }));
  const options = { db: getDb(), apply: true, fetchImpl, now: () => time, sleep: async (ms: number) => { time += ms; }, lock: { acquire: vi.fn(async () => true), release: vi.fn(async () => {}) } };
  await expect(backfillHomeJurisdictions({ ...options, lock: { ...options.lock, acquire: async () => false } })).rejects.toThrow("already running");
  expect(fetchImpl).not.toHaveBeenCalled();
  const result = await backfillHomeJurisdictions(options);
  expect(result.stopped).toBe("three_transient_failures");
  expect(result.counts.unavailable).toBe(3);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  expect(options.lock.release).toHaveBeenCalledOnce();
  expect((await backfillHomeJurisdictions({ ...options, stopped: () => true })).stopped).toBe("signal");
  expect(fetchImpl).toHaveBeenCalledTimes(3);
});

it("enforces persisted 429 cooldown across forward and fresh resumptions", async () => {
  await resetApp();
  const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
  const actor = (await insertUser("cooldown@example.com")).id;
  const search = await createSearch(actor, "Cooldown");
  if (!search.ok) throw new Error("search");
  for (let i = 0; i < 2; i++) await saveHome(actor, search.searchId, { url: `https://example.com/cooldown/${i}`, facts: { ...publicAddress, addressLine: `${1500+i} Public Blvd` } });
  let time = 0;
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 429, headers: { "Retry-After": "3600" } }));
  const options = { db: getDb(), apply: true, fetchImpl, now: () => time, sleep: async (ms: number) => { time += ms; }, lock: { acquire: async () => true, release: async () => {} } };
  const first = await backfillHomeJurisdictions(options);
  expect(first.retryAfter).toBe("1970-01-01T01:00:00.000Z");
  expect((await backfillHomeJurisdictions({ ...options, after: first.cursor })).stopped).toBe("http_429");
  expect((await backfillHomeJurisdictions(options)).stopped).toBe("http_429");
  expect(fetchImpl).toHaveBeenCalledOnce();
});

it("does not start a retry after SIGINT and leaves the interrupted home eligible", async () => {
  await resetApp();
  const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
  const actor = (await insertUser("signal@example.com")).id;
  const search = await createSearch(actor, "Signal");
  if (!search.ok) throw new Error("search");
  await saveHome(actor, search.searchId, { url: "https://example.com/signal", facts: publicAddress });
  let stopped = false, time = 0;
  const fetchImpl = vi.fn<typeof fetch>(async () => { stopped = true; return new Response("", { status: 503 }); });
  const options = { db: getDb(), apply: true, fetchImpl, stopped: () => stopped, now: () => time, sleep: async (ms: number) => { time += ms; }, lock: { acquire: async () => true, release: async () => {} } };
  const result = await backfillHomeJurisdictions(options);
  expect(result.stopped).toBe("signal");
  expect(result.cursor).toBeUndefined();
  expect(fetchImpl).toHaveBeenCalledOnce();
  expect((await backfillHomeJurisdictions({ ...options, apply: false })).eligible).toBe(1);
});

it("preserves consecutive API failures across locally handled insufficient addresses", async () => {
  await resetApp();
  const { asc, eq } = await import("drizzle-orm");
  const { homes } = await import("../../lib/db/schema");
  const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
  const actor = (await insertUser("interleaved@example.com")).id;
  const search = await createSearch(actor, "Interleaved");
  if (!search.ok) throw new Error("search");
  for (let i = 0; i < 6; i++) await saveHome(actor, search.searchId, { url: `https://example.com/interleave/${i}`, facts: { ...publicAddress, addressLine: `${1500+i} Public Blvd` } });
  const rows = await getDb().select().from(homes).orderBy(asc(homes.id));
  for (let i = 1; i < rows.length; i += 2) await getDb().update(homes).set({ addressLine: null }).where(eq(homes.id, rows[i].id));
  let time = 0;
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response("", { status: 500 }));
  const result = await backfillHomeJurisdictions({ db: getDb(), apply: true, fetchImpl, now: () => time, sleep: async ms => { time += ms; }, lock: { acquire: async () => true, release: async () => {} } });
  expect(result.stopped).toBe("three_transient_failures");
  expect(result.counts.insufficient_address).toBe(2);
  expect(result.counts.unavailable).toBe(3);
});

it("preserves the shared cooldown after a 429 races deletion and prevents online as well as resumed HTTP", async () => {
  await resetApp();
  const { asc, eq } = await import("drizzle-orm");
  const { homes } = await import("../../lib/db/schema");
  const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
  const { backfillHomeJurisdictions } = await import("../../lib/jurisdictions/backfill");
  const actor = (await insertUser("deleted-cooldown@example.com")).id;
  const search = await createSearch(actor, "Deleted cooldown");
  if (!search.ok) throw new Error("search");
  for (let i = 0; i < 2; i++) await saveHome(actor, search.searchId, { url: `https://example.com/deleted/${i}`, facts: { ...publicAddress, addressLine: `${1500+i} Public Blvd` } });
  const rows = await getDb().select().from(homes).orderBy(asc(homes.id));
  const fetchImpl = vi.fn<typeof fetch>(async () => {
    await getDb().delete(homes).where(eq(homes.id, rows[0].id));
    return new Response("", { status: 429, headers: { "Retry-After": "3600" } });
  });
  const options = { db: getDb(), apply: true, fetchImpl, now: () => 0, lock: { acquire: async () => true, release: async () => {} } };
  const result = await backfillHomeJurisdictions(options);
  expect(result.counts.raced).toBe(1);
  expect(result.stopped).toBe("http_429");
  expect((await backfillHomeJurisdictions({ ...options, after: result.cursor })).stopped).toBe("http_429");
  await resolveHome(actor, search.searchId, rows[1].id, { fetchImpl, now: () => 1000 });
  expect(fetchImpl).toHaveBeenCalledOnce();
  const [remaining] = await getDb().select().from(homes).where(eq(homes.id, rows[1].id));
  expect(remaining.jurisdictionLookup).toMatchObject({ status: "unavailable", errorCode: "http_429", retryAfter: "1970-01-01T01:00:00.000Z" });
});
