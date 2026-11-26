import { DrizzleQueryError, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { updateHome } from "../../lib/homes/commands";
import { issueListingReceipt } from "../../lib/homes/listing-receipt";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

async function captureHomeUpdates<T>(work: () => Promise<T>) {
  await getDb().execute(sql`create temporary table rlt162_update_events (home_id uuid)`);
  await getDb().execute(sql`create function pg_temp.rlt162_record_update() returns trigger language plpgsql as $$ begin insert into rlt162_update_events values (NEW.id); return NEW; end $$`);
  await getDb().execute(sql`create trigger rlt162_record_update after update on homes for each row execute function pg_temp.rlt162_record_update()`);
  try {
    const result = await work();
    return { result, updates: (await getDb().execute(sql`select * from rlt162_update_events`)).rows };
  } finally {
    await getDb().execute(sql`drop trigger rlt162_record_update on homes`);
    await getDb().execute(sql`drop function pg_temp.rlt162_record_update()`);
    await getDb().execute(sql`drop table rlt162_update_events`);
  }
}

describe("docs/specs/ci-hardening.md · RLT-162 unchanged home values", () => {
  beforeEach(async () => { await resetApp(); vi.stubEnv("LISTING_PROVENANCE_ENABLED", "true"); });

  it.each(["true", "false"])("price stored as 250,000 with listing origin stays unchanged when the user submits 250000, without an UPDATE, with tagging %s", async flag => {
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", flag);
    const { mailer } = await resetApp();
    const f = await commandFixture();
    await signIn("buyer@example.com", mailer);
    const updatedAt = new Date("2020-01-01T00:00:00.000Z");
    await getDb().update(homes).set({ priceCents: 25_000_000, fieldProvenance: { price_cents: "listing" }, updatedAt }).where(eq(homes.id, f.home.id));
    const form = new FormData();
    form.set("searchId", f.search.id);
    form.set("homeId", f.home.id);
    form.set("price", "250000");
    const { result, updates } = await captureHomeUpdates(() => updateHomeAction(null, form));
    expect(result).toEqual({ ok: true, homeId: f.home.id });
    expect(updates).toEqual([]);
    const [row] = await getDb().select().from(homes).where(eq(homes.id, f.home.id));
    expect(row.priceCents).toBe(25_000_000);
    expect(row.fieldProvenance).toEqual({ price_cents: "listing" });
    expect(row.updatedAt).toEqual(updatedAt);
  });

  it.each(["true", "false"])("a matched reread preserves equal scalar and trait origins and timestamps with tagging %s", async flag => {
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", flag);
    const f = await commandFixture();
    const updatedAt = new Date("2020-01-01T00:00:00.000Z");
    await getDb().update(homes).set({ priceCents: 25_000_000, traitFacts: { stories: 2 }, fieldProvenance: { price_cents: "user", "traits.stories": "user" }, updatedAt }).where(eq(homes.id, f.home.id));
    const facts = { priceCents: 25_000_000, traits: { stories: 2 } };
    const [before] = await getDb().select().from(homes).where(eq(homes.id, f.home.id));
    const readReceipt = issueListingReceipt({ actorId: f.people.buyer, searchId: f.search.id, canonicalUrl: before.canonicalUrl, facts }, process.env.AUTH_SECRET!);
    const { result, updates } = await captureHomeUpdates(() => updateHome(f.people.buyer, f.search.id, f.home.id, facts, { readReceipt }));
    expect(result).toEqual({ ok: true, homeId: f.home.id });
    expect(updates).toEqual([]);
    expect((await getDb().select().from(homes).where(eq(homes.id, f.home.id)))[0]).toEqual(before);
  });

  it("a mixed patch stamps changed values and preserves the origins of equal submitted values", async () => {
    const f = await commandFixture();
    const updatedAt = new Date("2020-01-01T00:00:00.000Z");
    await getDb().update(homes).set({
      priceCents: 25_000_000, beds: 3, traitFacts: { stories: 2, fenced: true },
      fieldProvenance: { price_cents: "listing", beds: "listing", "traits.stories": "listing", "traits.fenced": "listing" }, updatedAt,
    }).where(eq(homes.id, f.home.id));
    const patch = { priceCents: 25_000_000, beds: 4, traits: { stories: 2, fenced: false } };
    const changed = await captureHomeUpdates(() => updateHome(f.people.buyer, f.search.id, f.home.id, patch));
    expect(changed.result).toEqual({ ok: true, homeId: f.home.id });
    expect(changed.updates).toEqual([{ home_id: f.home.id }]);
    const [row] = await getDb().select().from(homes).where(eq(homes.id, f.home.id));
    expect(row).toMatchObject({ priceCents: 25_000_000, beds: 4, traitFacts: { stories: 2, fenced: false },
      fieldProvenance: { price_cents: "listing", beds: "user", "traits.stories": "listing", "traits.fenced": "user" } });
    expect(row.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
    const repeated = await captureHomeUpdates(() => updateHome(f.people.buyer, f.search.id, f.home.id, patch));
    expect(repeated.updates).toEqual([]);
    expect((await getDb().select().from(homes).where(eq(homes.id, f.home.id)))[0]).toEqual(row);
  });

  it("a database check violation returns validation and rolls back the whole patch", async () => {
    const { mailer } = await resetApp();
    const f = await commandFixture();
    await signIn("buyer@example.com", mailer);
    const [before] = await getDb().select().from(homes).where(eq(homes.id, f.home.id));
    // Simulate a table check stricter than application validation, without mocking the writer.
    await getDb().execute(sql`alter table homes add constraint rlt162_beds_check check (beds is null or beds <= 4)`);
    try {
      const form = new FormData();
      form.set("searchId", f.search.id);
      form.set("homeId", f.home.id);
      form.set("beds", "5");
      form.set("price", "260000");
      expect(await updateHomeAction(null, form)).toEqual({ ok: false, code: "validation" });
      expect((await getDb().select().from(homes).where(eq(homes.id, f.home.id)))[0]).toEqual(before);
    } finally {
      await getDb().execute(sql`alter table homes drop constraint rlt162_beds_check`);
    }
  });

  it.each([undefined, "ECONNRESET"])("rethrows a wrapped non-SQLSTATE failure even when parameters contain check-violation text (%s)", async code => {
    const f = await commandFixture();
    const before = (await getDb().select().from(homes).where(eq(homes.id, f.home.id)))[0];
    const summary = "A fixture summary that says violates check";
    const cause = Object.assign(new Error("fixture connection failure"), code ? { code } : {});
    const failure = new DrizzleQueryError("update homes set summary = $1", [summary], cause);
    const transaction = vi.spyOn(getDb(), "transaction").mockRejectedValueOnce(failure);
    try {
      await expect(updateHome(f.people.buyer, f.search.id, f.home.id, { summary })).rejects.toBe(failure);
      expect((await getDb().select().from(homes).where(eq(homes.id, f.home.id)))[0]).toEqual(before);
    } finally {
      transaction.mockRestore();
    }
  });
});
