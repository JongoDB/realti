import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as pause } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { updateHome } from "../../lib/homes/commands";
import { issueListingReceipt } from "../../lib/homes/listing-receipt";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

const context = vi.hoisted(() => ({ current: null as AsyncLocalStorage<AppDatabase> | null }));
vi.mock("../../lib/db/client", async importOriginal => {
  const original = await importOriginal<typeof import("../../lib/db/client")>();
  return { ...original, getDb: () => context.current?.getStore() ?? original.getDb() };
});

describe("docs/specs/ci-hardening.md · RLT-32 transactional home patches", () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = createHardeningPool();
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
    context.current = new AsyncLocalStorage<AppDatabase>();
  });
  beforeEach(async () => {
    await pool.query("truncate searches cascade");
    await pool.query('delete from "user"');
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "true");
  });
  afterAll(async () => { context.current = null; setTestDb(null); await pool?.end(); });

  async function using<T>(client: PoolClient, run: () => Promise<T>) {
    return context.current!.run(drizzle(client, { schema }), run);
  }

  it("independent stale forms merge different scalar and trait keys against the locked latest row", async () => {
    const f = await commandFixture();
    const extracted = { beds: 4, traits: { stories: 2 } };
    const readReceipt = issueListingReceipt({ actorId: f.people.buyer, searchId: f.search.id,
      canonicalUrl: f.home.canonicalUrl, facts: extracted }, process.env.AUTH_SECRET!);
    const clients = await Promise.all([pool.connect(), pool.connect()]);
    try {
      const pids = await Promise.all(clients.map(async c => (await c.query("select pg_backend_pid() as pid")).rows[0].pid));
      expect(new Set(pids).size).toBe(2);
      const results = await Promise.all([
        using(clients[0], () => updateHome(f.people.buyer, f.search.id, f.home.id, extracted, { readReceipt })),
        using(clients[1], () => updateHome(f.people.partner, f.search.id, f.home.id, { baths: 3, traits: { fenced: false } })),
      ]);
      expect(results.every(r => r.ok)).toBe(true);
      const row = (await pool.query("select beds,baths,trait_facts,field_provenance from homes where id=$1", [f.home.id])).rows[0];
      expect(Number(row.beds)).toBe(4);
      expect(Number(row.baths)).toBe(3);
      expect(row.trait_facts).toEqual({ stories: 2, fenced: false });
      expect(row.field_provenance).toMatchObject({ beds: "listing", baths: "user", "traits.stories": "listing", "traits.fenced": "user" });
    } finally { clients.forEach(c => c.release()); }
  });

  it("a no-op emits no UPDATE and keeps updated_at and historical provenance bytes", async () => {
    const f = await commandFixture();
    const historical = { beds: "listing", legacy: { retained: "untouched" }, city: "user" };
    await pool.query("update homes set field_provenance=$2,updated_at='2020-01-01' where id=$1", [f.home.id, historical]);
    const statements: string[] = [];
    const db = drizzle(pool, { schema, logger: { logQuery(query) { statements.push(query); } } });
    expect(await context.current!.run(db, () => updateHome(f.people.buyer, f.search.id, f.home.id, {}))).toMatchObject({ ok: true });
    expect(statements.filter(s => /^update\s+"homes"/i.test(s))).toEqual([]);
    const row = (await pool.query("select updated_at,field_provenance from homes where id=$1", [f.home.id])).rows[0];
    expect(row.updated_at.toISOString()).toBe("2020-01-01T00:00:00.000Z");
    expect(row.field_provenance).toEqual(historical);
  });

  it("waits on the scoped home row lock and the last committed same-field patch wins", async () => {
    const f = await commandFixture();
    const holder = await pool.connect();
    const writer = await pool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await holder.query("begin");
      await holder.query("update homes set beds=2,field_provenance=$2 where id=$1", [f.home.id, { beds: "listing" }]);
      const pid = (await writer.query("select pg_backend_pid() as pid")).rows[0].pid;
      pending = using(writer, () => updateHome(f.people.buyer, f.search.id, f.home.id, { beds: 5 }));
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        const row = (await pool.query("select wait_event_type from pg_stat_activity where pid=$1", [pid])).rows[0];
        if (row?.wait_event_type === "Lock") { waiting = true; break; }
        await pause(10);
      }
      expect(waiting, "writer actually waits on the held Postgres row").toBe(true);
      await holder.query("commit");
      expect(await pending).toMatchObject({ ok: true });
      expect(Number((await pool.query("select beds from homes where id=$1", [f.home.id])).rows[0].beds)).toBe(5);
      expect((await pool.query("select field_provenance from homes where id=$1", [f.home.id])).rows[0].field_provenance).toEqual({ beds: "user" });
    } finally {
      await holder.query("rollback");
      await pending?.catch(() => {});
      holder.release(); writer.release();
    }
  });

  it("preserves undefined, clears null, and keeps explicit zero and false in sparse scalar/trait patches", async () => {
    const f = await commandFixture();
    await pool.query("update homes set beds=3,baths=2,garage=true,trait_facts=$2,field_provenance=$3 where id=$1", [f.home.id,
      { stories: 2, fenced: true, garageStalls: 2 }, { beds: "listing", baths: "user", garage: "listing", "traits.stories": "listing", "traits.fenced": "listing", "traits.garageStalls": "user" }]);
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, {
      beds: undefined, baths: null, garage: false, parkingSpaces: 0,
      traits: { stories: undefined, fenced: false, garageStalls: 0 },
    })).toMatchObject({ ok: true });
    let row = (await pool.query("select * from homes where id=$1", [f.home.id])).rows[0];
    expect(Number(row.beds)).toBe(3); expect(row.baths).toBeNull(); expect(row.garage).toBe(false); expect(Number(row.parking_spaces)).toBe(0);
    expect(row.trait_facts).toEqual({ stories: 2, fenced: false, garageStalls: 0 });
    expect(row.field_provenance).toEqual({ beds: "listing", garage: "user", parking_spaces: "user", "traits.stories": "listing", "traits.fenced": "user", "traits.garageStalls": "user" });
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { traits: { stories: null } })).toMatchObject({ ok: true });
    row = (await pool.query("select trait_facts,field_provenance from homes where id=$1", [f.home.id])).rows[0];
    expect(row.trait_facts).toEqual({ fenced: false, garageStalls: 0 });
    expect(row.field_provenance).not.toHaveProperty("traits.stories");
  });

  it("prevalidates before opening a transaction and writes no invalid, forbidden or foreign home", async () => {
    const f = await commandFixture();
    const statements: string[] = [];
    const db = drizzle(pool, { schema, logger: { logQuery(query) { statements.push(query); } } });
    expect(await context.current!.run(db, () => updateHome(f.people.buyer, f.search.id, f.home.id, { beds: -1 }))).toMatchObject({ code: "validation" });
    expect(statements.some(s => /^begin/i.test(s))).toBe(false);
    expect(await updateHome(f.people.family, f.search.id, f.home.id, { beds: 5 })).toMatchObject({ code: "forbidden" });
    expect(await updateHome(f.people.buyer, f.search.id, crypto.randomUUID(), { beds: 5 })).toMatchObject({ code: "not_found" });
    expect((await pool.query("select beds from homes where id=$1", [f.home.id])).rows[0].beds).toBeNull();
  });

  it("updates only intended columns and a repeated equal patch does not advance its timestamp", async () => {
    const f = await commandFixture();
    const statements: string[] = [];
    const db = drizzle(pool, { schema, logger: { logQuery(query) { statements.push(query); } } });
    await context.current!.run(db, () => updateHome(f.people.buyer, f.search.id, f.home.id, { beds: 4 }));
    const updates = statements.filter(s => /^update\s+"homes"/i.test(s));
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain('"beds" =');
    expect(updates[0]).not.toContain('"baths" =');
    expect(updates[0]).not.toContain('"trait_facts" =');
    const before = (await pool.query("select updated_at from homes where id=$1", [f.home.id])).rows[0];
    statements.length = 0;
    await context.current!.run(db, () => updateHome(f.people.buyer, f.search.id, f.home.id, { beds: 4 }));
    expect(statements.filter(s => /^update\s+"homes"/i.test(s))).toEqual([]);
    expect((await pool.query("select updated_at from homes where id=$1", [f.home.id])).rows[0]).toEqual(before);
  });

  it("a database failure rolls back facts, traits, provenance, cover and gallery together", async () => {
    const f = await commandFixture();
    await pool.query("update homes set source='zillow',image_url=$2,listing_photo_urls=$3 where id=$1", [f.home.id, "https://photos.zillowstatic.com/old.webp", ["https://photos.zillowstatic.com/old.webp"]]);
    const before = (await pool.query("select * from homes where id=$1", [f.home.id])).rows[0];
    await pool.query("create function rlt32_reject_home_update() returns trigger language plpgsql as $$ begin raise exception 'fixture failure' using errcode='P0001'; end $$");
    try {
      await pool.query("create trigger rlt32_reject_update after update on homes for each row execute function rlt32_reject_home_update()");
      await expect(updateHome(f.people.buyer, f.search.id, f.home.id, { beds: 4, traits: { stories: 2 } }, { photoUrls: ["https://photos.zillowstatic.com/new.webp"] })).rejects.toThrow();
      expect((await pool.query("select * from homes where id=$1", [f.home.id])).rows[0]).toEqual(before);
    } finally {
      await pool.query("drop trigger if exists rlt32_reject_update on homes");
      await pool.query("drop function rlt32_reject_home_update()");
    }
  });

  it("tagging off preserves a9b9f79-style history and always merges traits transactionally", async () => {
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "false");
    const f = await commandFixture();
    // a9b9f79 applyFacts used these column-name user stamps, without trait stamps.
    const history = { address_line: "user", city: "user", beds: "user", opaque_history: "retained" };
    await pool.query("update homes set beds=3,trait_facts=$2,field_provenance=$3 where id=$1", [f.home.id, { stories: 2 }, history]);
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { baths: 2, traits: { fenced: false } })).toMatchObject({ ok: true });
    const row = (await pool.query("select trait_facts,field_provenance from homes where id=$1", [f.home.id])).rows[0];
    expect(row.trait_facts).toEqual({ stories: 2, fenced: false });
    expect(row.field_provenance).toEqual({ ...history, baths: "user" });
  });

  it("a deletion fence refuses the entire patch without touching the home", async () => {
    const f = await commandFixture();
    const before = (await pool.query("select * from homes where id=$1", [f.home.id])).rows[0];
    await pool.query("update searches set deletion_request_id=$2 where id=$1", [f.search.id, crypto.randomUUID()]);
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { beds: 5, traits: { stories: 2 } })).toMatchObject({ code: "not_found" });
    expect((await pool.query("select * from homes where id=$1", [f.home.id])).rows[0]).toEqual(before);
  });

  it("tagging off removes stale attribution from an edited trait while preserving untouched origins", async () => {
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "false");
    const f = await commandFixture();
    await pool.query("update homes set trait_facts=$2,field_provenance=$3 where id=$1", [f.home.id,
      { stories: 2, fenced: true }, { "traits.stories": "listing", "traits.fenced": "listing" }]);
    expect(await updateHome(f.people.buyer, f.search.id, f.home.id, { traits: { stories: 3 } })).toMatchObject({ ok: true });
    const row = (await pool.query("select trait_facts,field_provenance from homes where id=$1", [f.home.id])).rows[0];
    expect(row.trait_facts).toEqual({ stories: 3, fenced: true });
    expect(row.field_provenance).toEqual({ "traits.fenced": "listing" });
  });
});
