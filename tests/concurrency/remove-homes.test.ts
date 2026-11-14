// Guarded loopback PostgreSQL only; never DATABASE_URL.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { createDeal } from "../../lib/deals/commands";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { setMailerForTests } from "../../lib/email/mailer";
import { deleteHomes } from "../../lib/homes/commands";
import { applyOfferAction } from "../../lib/offers/transition";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { completePhoto, preparePhoto, setBeforePhotoInsertForTests } from "../../lib/photos/complete";
import { commandFixture } from "../deals/command-fixtures";
import { createHardeningPool } from "./postgres";

let pool: Pool;
let blocker: PoolClient;

describe("docs/specs/search-management.md", () => {
  beforeAll(async () => {
    pool = createHardeningPool();
    pool.options.application_name = "rlt135-race";
    blocker = await pool.connect();
    await migrate(drizzle(pool, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
  }, 60_000);
  beforeEach(async () => {
    await blocker.query("rollback");
    await pool.query('truncate searches cascade');
    await pool.query('delete from "user"');
    setMailerForTests(new MemoryMailer());
    setBlobStoreForTests(createMemoryBlobStore());
    setBeforePhotoInsertForTests(null);
  });
  afterAll(async () => {
    setBeforePhotoInsertForTests(null);
    setBlobStoreForTests(null);
    setTestDb(null);
    await blocker?.query("rollback");
    blocker?.release(true);
    await pool?.end();
  });
  async function waiting(fragment: string, n = 1) {
    await vi.waitFor(async () => {
      const result = await pool.query("select count(*)::int as n from pg_stat_activity where application_name='rlt135-race' and wait_event_type='Lock' and query like $1", [`%${fragment}%`]);
      expect(result.rows[0].n).toBe(n);
    }, { timeout: 5_000, interval: 20 });
  }
  async function fixture() {
    const f = await commandFixture();
    const [extra] = await getDb().insert(schema.homes).values({ searchId: f.search.id, source: "other", sourceUrl: "https://example.com/extra", canonicalUrl: "https://example.com/extra", savedByUserId: f.people.buyer }).returning();
    return { ...f, extra };
  }
  async function draft(f: Awaited<ReturnType<typeof fixture>>) {
    const result = await applyOfferAction(f.people.buyer, f.search.id, f.home.id, "create", { offerPriceCents: 100 });
    if (!result.ok) throw new Error(result.code);
    return result.offerIntentId!;
  }
  it("a send committed ahead of the batch intent read keeps its home", async () => {
    const f = await fixture();
    const intent = await draft(f);
    await blocker.query("begin");
    await blocker.query("select id from offer_intents where id=$1 for update", [intent]);
    const sending = applyOfferAction(f.people.buyer, f.search.id, f.home.id, "send");
    await waiting('update "offer_intents"');
    const removing = deleteHomes(f.people.partner, f.search.id, [f.extra.id, f.home.id]);
    await waiting('from "offer_intents"');
    await blocker.query("commit");
    expect(await sending).toMatchObject({ ok: true, status: "sent" });
    expect(await removing).toEqual({ ok: true, removed: [f.extra.id], kept: [f.home.id], missing: [] });
  });
  it("a send waiting behind the batch intent lock gets illegal_transition", async () => {
    const f = await fixture();
    const intent = await draft(f);
    await blocker.query("begin");
    await blocker.query("select id from offer_intents where id=$1 for update", [intent]);
    const removing = deleteHomes(f.people.buyer, f.search.id, [f.home.id, f.extra.id]);
    await waiting('from "offer_intents"');
    const sending = applyOfferAction(f.people.buyer, f.search.id, f.home.id, "send");
    await waiting('update "offer_intents"');
    await blocker.query("commit");
    expect(await removing).toEqual({ ok: true, removed: [f.home.id, f.extra.id].sort(), kept: [], missing: [] });
    expect(await sending).toEqual({ ok: false, code: "illegal_transition" });
  });
  it("createDeal queues behind a batch on the home without a cycle", async () => {
    const f = await fixture();
    const intent = await draft(f);
    await blocker.query("begin");
    await blocker.query("select id from offer_intents where id=$1 for update", [intent]);
    const removing = deleteHomes(f.people.buyer, f.search.id, [f.home.id, f.extra.id]);
    await waiting('from "offer_intents"');
    const creating = createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, originOfferIntentId: intent, effectiveOn: "2026-11-14" });
    await waiting('from "homes"');
    await blocker.query("commit");
    expect(await removing).toMatchObject({ ok: true, removed: [f.home.id, f.extra.id].sort() });
    expect(await creating).toEqual({ ok: false, code: "not_found" });
  });
  it("a batch queues behind createDeal's home lock and preserves the Deal snapshot", async () => {
    const f = await fixture();
    const intent = await draft(f);
    await blocker.query("begin");
    await blocker.query("select id from offer_intents where id=$1 for update", [intent]);
    const creating = createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, originOfferIntentId: intent, effectiveOn: "2026-11-14" });
    await waiting('from "offer_intents"');
    const removing = deleteHomes(f.people.buyer, f.search.id, [f.home.id, f.extra.id]);
    await waiting('from "homes"');
    await blocker.query("commit");
    expect(await creating).toMatchObject({ ok: true });
    expect(await removing).toMatchObject({ ok: true });
    const { rows } = await pool.query("select home_id, home_snapshot from deals");
    expect(rows).toMatchObject([{ home_id: null, home_snapshot: { addressLine: "1 Main St" } }]);
  });
  it("photo completion waits on the home before claiming its upload, so a batch cannot deadlock", async () => {
    const f = await fixture();
    const intent = await draft(f);
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
    const upload = await preparePhoto(f.people.buyer, f.search.id, f.home.id, { byteSize: bytes.length, contentType: "image/png" });
    if (!upload.ok) throw new Error(upload.code);
    const store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    await store.put(upload.storageKey, bytes, "image/png");
    await blocker.query("begin");
    await blocker.query("select id from offer_intents where id=$1 for update", [intent]);
    const removing = deleteHomes(f.people.buyer, f.search.id, [f.home.id, f.extra.id]);
    await waiting('from "offer_intents"');
    const completing = completePhoto(f.people.buyer, f.search.id, f.home.id, upload.storageKey);
    await waiting('from "homes"');
    expect((await pool.query("select completed_at from photo_uploads where id=$1", [upload.uploadId])).rows[0].completed_at).toBeNull();
    await blocker.query("commit");
    expect(await removing).toMatchObject({ ok: true });
    expect(await completing).toEqual({ ok: false, code: "not_found" });
    expect(store.objects.size).toBe(0);
  });
  it("a batch waits for a completing photo then deletes its committed storage key", async () => {
    const f = await fixture();
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
    const upload = await preparePhoto(f.people.buyer, f.search.id, f.home.id, { byteSize: bytes.length, contentType: "image/png" });
    if (!upload.ok) throw new Error(upload.code);
    const store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    await store.put(upload.storageKey, bytes, "image/png");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const entered = new Promise<void>((resolve) => { reached = resolve; });
    setBeforePhotoInsertForTests(async () => { reached(); await gate; });
    const completing = completePhoto(f.people.buyer, f.search.id, f.home.id, upload.storageKey);
    await entered;
    const removing = deleteHomes(f.people.buyer, f.search.id, [f.home.id, f.extra.id]);
    try { await waiting('from "homes"'); } finally { release(); }
    expect(await completing).toMatchObject({ ok: true });
    expect(await removing).toMatchObject({ ok: true });
    expect(store.objects.size).toBe(0);
  });
});
