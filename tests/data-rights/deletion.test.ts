import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireMember } from "../../lib/authz";
import { homes, memberships, searches } from "../../lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { insertUser, resetApp } from "../helpers/db";
import { getDb } from "../../lib/db/client";
import { scheduleSearchDeletion, undoSearchDeletion, getSearchDeletionStatus } from "../../lib/data-rights/deletion";
import { runSearchErasureWorker } from "../../lib/data-rights/worker";
import { dataRightsCopy } from "../../lib/copy/data-rights";

const freshBuyer = (id: string) => ({ userId: id, sessionCreatedAt: new Date() });

describe("docs/specs/data-rights.md", () => {
  beforeEach(resetApp);
  afterEach(() => vi.unstubAllEnvs());

  it("Buyer schedules a search's deletion, members are fenced, undo restores access, and erasure after grace removes its rows.", async () => {
    const f = await commandFixture();
    const actor = { userId: f.people.buyer, sessionCreatedAt: new Date() };
    process.env.TRUST_DELETION_ENABLED = "true";
    try {
      const scheduled = await scheduleSearchDeletion(actor, f.search.id, " Home ", crypto.randomUUID());
      expect(scheduled).toMatchObject({ ok: true });
      for (const role of ["buyer", "partner", "family", "agent"]) {
        expect(await requireMember(f.people[role], f.search.id)).toEqual({ ok: false, code: "not_found" });
      }
      expect(await f.db.select().from(memberships).where(eq(memberships.searchId, f.search.id))).toHaveLength(4);
      expect(await undoSearchDeletion(actor, f.search.id)).toMatchObject({ ok: true });
      expect((await requireMember(f.people.partner, f.search.id)).ok).toBe(true);
      expect((await f.db.select().from(homes).where(eq(homes.id, f.home.id)))).toHaveLength(1);
      const again = await scheduleSearchDeletion(actor, f.search.id, "Home", crypto.randomUUID());
      expect(again).toMatchObject({ ok: true });
      if (!again.ok) throw new Error(again.code);
      await f.db.execute(sql`update data_deletion_requests set requested_at = now() - interval '8 days', purge_after = now() - interval '1 day' where id = ${again.requestId}`);
      const authority = { origin: "https://realti.example", projectId: "rlt140-local" };
      await f.db.execute(sql`insert into data_rights_runtime (id, worker_origin, project_id, generation)
        values (1, ${authority.origin}, ${authority.projectId}, 1) on conflict (id) do update
        set worker_origin = excluded.worker_origin, project_id = excluded.project_id, generation = excluded.generation`);
      expect(await runSearchErasureWorker({ db: f.db, authority, requestId: again.requestId })).toMatchObject({ code: "ok", erased: 1 });
      expect(await f.db.select().from(searches).where(eq(searches.id, f.search.id))).toHaveLength(0);
      expect(await f.db.select().from(homes).where(eq(homes.id, f.home.id))).toHaveLength(0);
      expect(await f.db.select().from(memberships).where(eq(memberships.searchId, f.search.id))).toHaveLength(0);
      expect(await getSearchDeletionStatus(f.people.buyer, f.search.id)).toMatchObject({ state: "cleanup_pending", canUndo: false });
      expect(await getSearchDeletionStatus(f.people.partner, f.search.id)).toBeNull();
    } finally {
      delete process.env.TRUST_DELETION_ENABLED;
    }
  });

  it("uses database time, snapshots and a version without retaining confirmation text; retries preserve the deadline", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const actor = freshBuyer(f.people.buyer);
    const mutation = crypto.randomUUID();
    const first = await scheduleSearchDeletion(actor, f.search.id, " Home ", mutation);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error(first.code);
    expect(await scheduleSearchDeletion(actor, f.search.id, "Home", mutation)).toEqual(first);
    expect(await scheduleSearchDeletion(actor, f.search.id, "Home", crypto.randomUUID())).toEqual(first);
    const rows = await f.db.execute(sql`select *, purge_after = requested_at + interval '168 hours' as seven_days
      from data_deletion_requests where id = ${first.requestId}`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ target_kind: "search", search_id_snapshot: f.search.id,
      requester_user_id: f.people.buyer, mutation_id: mutation, state: "pending", seven_days: true });
    expect(rows.rows[0].copy_version).toBeTruthy();
    expect(JSON.stringify(rows.rows[0])).not.toContain('"Home"');
    expect((await f.db.select().from(searches).where(eq(searches.id, f.search.id)))[0].deletionRequestId).toBe(first.requestId);
  });

  it("preserves the original deadline when a valid search UUID is written in uppercase", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const buyer = await insertUser("buyer@example.com");
    const searchId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const db = getDb();
    await db.insert(searches).values({ id: searchId, ownerUserId: buyer.id, name: "Home" });
    await db.insert(memberships).values({ searchId, userId: buyer.id, role: "buyer" });
    const actor = freshBuyer(buyer.id), mutation = crypto.randomUUID();
    const scheduled = await scheduleSearchDeletion(actor, searchId.toUpperCase(), "Home", mutation);
    expect(scheduled.ok).toBe(true);
    expect(await scheduleSearchDeletion(actor, searchId.toUpperCase(), "Home", mutation)).toEqual(scheduled);
  });

  it("returns the fixed undone code for a retried scheduling mutation after the buyer cancelled its request", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const actor = freshBuyer(f.people.buyer), mutation = crypto.randomUUID();
    const scheduled = await scheduleSearchDeletion(actor, f.search.id, "Home", mutation);
    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) throw new Error(scheduled.code);
    expect(await undoSearchDeletion(actor, f.search.id)).toEqual({ ok: true });

    expect(await scheduleSearchDeletion(actor, f.search.id, "Home", mutation)).toEqual({ ok: false, code: "undone" });
    expect((await f.db.select().from(searches).where(eq(searches.id, f.search.id)))[0].deletionRequestId).toBeNull();
    expect((await f.db.execute(sql`select state from data_deletion_requests where id = ${scheduled.requestId}`)).rows).toEqual([{ state: "cancelled" }]);
  });

  it("keeps a cancelled mutation scoped to its original search", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const actor = freshBuyer(f.people.buyer), mutation = crypto.randomUUID();
    expect((await scheduleSearchDeletion(actor, f.search.id, "Home", mutation)).ok).toBe(true);
    expect(await undoSearchDeletion(actor, f.search.id)).toEqual({ ok: true });
    const [other] = await f.db.insert(searches).values({ ownerUserId: actor.userId, name: "Other" }).returning();
    await f.db.insert(memberships).values({ searchId: other.id, userId: actor.userId, role: "buyer" });
    expect(await scheduleSearchDeletion(actor, other.id, "Other", mutation)).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(searches).where(eq(searches.id, other.id)))[0].deletionRequestId).toBeNull();
  });

  it("requires the current buyer, a fresh session, the exact case-sensitive name and a mutation UUID", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const call = (actor: Parameters<typeof scheduleSearchDeletion>[0], name = "Home", mutation = crypto.randomUUID()) =>
      scheduleSearchDeletion(actor, f.search.id, name, mutation);
    expect(await call(null)).toEqual({ ok: false, code: "unauthenticated" });
    for (const role of ["partner", "family", "agent"]) expect(await call(freshBuyer(f.people[role]))).toEqual({ ok: false, code: "forbidden" });
    expect(await call(freshBuyer(f.people.other))).toEqual({ ok: false, code: "not_found" });
    expect(await call({ userId: f.people.buyer, sessionCreatedAt: new Date(Date.now() - 86_400_000) })).toEqual({ ok: false, code: "reauth_required" });
    expect(await call({ userId: f.people.buyer, sessionCreatedAt: new Date(Date.now() + 86_400_000) })).toEqual({ ok: false, code: "reauth_required" });
    expect(await call(freshBuyer(f.people.buyer), "home")).toEqual({ ok: false, code: "confirmation_mismatch" });
    expect(await call(freshBuyer(f.people.buyer), "Home", "bad-uuid")).toEqual({ ok: false, code: "validation" });
    expect((await f.db.select().from(searches).where(eq(searches.id, f.search.id)))[0].deletionRequestId).toBeNull();
  });

  it("returns a fixed disabled code and never clears existing fences when a flag is switched off", async () => {
    const f = await commandFixture();
    const actor = freshBuyer(f.people.buyer);
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    expect(await scheduleSearchDeletion(actor, f.search.id, "Home", crypto.randomUUID())).toEqual({ ok: false, code: "deletion_disabled" });
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    expect((await scheduleSearchDeletion(actor, f.search.id, "Home", crypto.randomUUID())).ok).toBe(true);
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    expect(await requireMember(f.people.buyer, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await undoSearchDeletion(actor, f.search.id)).toEqual({ ok: true });
    expect((await requireMember(f.people.buyer, f.search.id)).ok).toBe(true);
  });

  it("recovery discloses only the scheduled notice to members and nothing to outsiders", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const scheduled = await scheduleSearchDeletion(freshBuyer(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    expect(scheduled.ok).toBe(true);
    expect(await getSearchDeletionStatus(f.people.buyer, f.search.id)).toMatchObject({ name: "Home", canUndo: true, state: "pending" });
    for (const role of ["partner", "family", "agent"]) {
      const status = await getSearchDeletionStatus(f.people[role], f.search.id);
      expect(status).toMatchObject({ canUndo: false, state: "pending" });
      expect(status).not.toHaveProperty("name");
    }
    expect(await getSearchDeletionStatus(f.people.other, f.search.id)).toBeNull();
    expect(await getSearchDeletionStatus(null, f.search.id)).toBeNull();
  });

  it("undo restores only independently valid access and never extends grace for a delayed worker", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const actor = freshBuyer(f.people.buyer);
    await scheduleSearchDeletion(actor, f.search.id, "Home", crypto.randomUUID());
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner));
    expect(await undoSearchDeletion(freshBuyer(f.people.partner), f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect(await undoSearchDeletion({ ...actor, sessionCreatedAt: new Date(Date.now() - 86_400_000) }, f.search.id)).toEqual({ ok: false, code: "reauth_required" });
    expect(await undoSearchDeletion(actor, f.search.id)).toEqual({ ok: true });
    expect(await requireMember(f.people.partner, f.search.id)).toEqual({ ok: false, code: "not_found" });
    expect((await requireMember(f.people.family, f.search.id)).ok).toBe(true);
    const again = await scheduleSearchDeletion(actor, f.search.id, "Home", crypto.randomUUID());
    if (!again.ok) throw new Error(again.code);
    await f.db.execute(sql`update data_deletion_requests set requested_at = now() - interval '8 days', purge_after = now() where id = ${again.requestId}`);
    expect(await undoSearchDeletion(actor, f.search.id)).toEqual({ ok: false, code: "deletion_too_late" });
    expect(await getSearchDeletionStatus(f.people.buyer, f.search.id)).toMatchObject({ canUndo: false });
  });

  it("cannot create an account deletion request, including direct inserts", async () => {
    await expect(getDb().execute(sql`insert into data_deletion_requests
      (target_kind, search_id_snapshot, mutation_id, purge_after, copy_version)
      values ('account', ${crypto.randomUUID()}::uuid, ${crypto.randomUUID()}::uuid, now() + interval '7 days', 'v1')`)).rejects.toThrow();
    expect((await getDb().execute(sql`select id from data_deletion_requests where target_kind = 'account'`)).rows).toEqual([]);
  });

  it("uses the specified pending and delayed copy with separate backup retention and no export sentence", () => {
    expect(dataRightsCopy.deadline("date")).toBe("Erasure starts after date. Status stays here until database and file cleanup finish. Backup copies expire separately.");
    expect(dataRightsCopy.delayed).toBe("Deletion delayed · Your data stays unavailable while Realti retries.");
    expect(dataRightsCopy.body).not.toContain("Download an export");
  });

  it("the requester retains cleanup status after root erasure without retaining the search name", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await commandFixture();
    const request = await scheduleSearchDeletion(freshBuyer(f.people.buyer), f.search.id, "Home", crypto.randomUUID());
    if (!request.ok) throw new Error(request.code);
    await f.db.delete(searches).where(eq(searches.id, f.search.id));
    await f.db.execute(sql`update data_deletion_requests set state='cleanup_pending',database_erased_at=now() where id=${request.requestId}`);
    const status = await getSearchDeletionStatus(f.people.buyer, f.search.id);
    expect(status).toMatchObject({ buyer: true, state: "cleanup_pending", canUndo: false });
    expect(status).not.toHaveProperty("name");
    expect(await getSearchDeletionStatus(f.people.partner, f.search.id)).toBeNull();
    expect(await getSearchDeletionStatus(f.people.other, f.search.id)).toBeNull();
  });
});
