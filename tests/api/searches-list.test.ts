import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { apiFixture, apiRoles } from "./fixtures";
import { and, eq } from "drizzle-orm";
import { homes, memberships, offerIntents, plans, searches, user } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import * as deletion from "../../lib/data-rights/deletion";
import * as cardReader from "../../app/searches/cards";

async function collectionApi() {
  const routePath = "../../app/api/v1/searches/route";
  const route = await import(routePath).catch(() => ({})) as Record<string, unknown>;
  expect(route.GET, "99b provides the native searches collection GET").toBeTypeOf("function");
  const schemaPath = "../../lib/api/v1/searches";
  const schemas = await import(schemaPath) as { searchesListResponseSchema: z.ZodType };
  return { GET: route.GET as (request: Request) => Promise<Response>, schema: schemas.searchesListResponseSchema };
}

async function readList(f: Awaited<ReturnType<typeof apiFixture>>, role: Exclude<typeof apiRoles[number], "anonymous"> = "buyer", query = "") {
  const { GET, schema } = await collectionApi();
  const response = await GET(new Request(`http://localhost:3000/api/v1/searches${query}`, {
    headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors[role].cookie },
  }));
  const raw = await response.json();
  expect(response.status).toBe(200);
  schema.parse(raw);
  return raw.data;
}

async function domainState(f: Awaited<ReturnType<typeof apiFixture>>) {
  return Promise.all([
    f.db.select().from(searches).orderBy(searches.id), f.db.select().from(memberships).orderBy(memberships.id),
    f.db.select().from(homes).orderBy(homes.id), f.db.select().from(plans).orderBy(plans.id),
    f.db.select().from(offerIntents).orderBy(offerIntents.id),
  ]);
}

describe("docs/specs/native-apps.md", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("returns the viewer's searches and only the tile actions each role may take", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture();
    const { GET, schema } = await collectionApi();
    for (const role of apiRoles) {
      const response = await GET(new Request("http://localhost:3000/api/v1/searches", { headers: {
        "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }),
      } }));
      const raw = await response.json();
      schema.parse(raw);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      if (role === "anonymous") {
        expect(response.status).toBe(401);
        expect(raw).toEqual({ ok: false, code: "unauthenticated" });
        continue;
      }
      expect(response.status).toBe(200);
      expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
      expect(Object.keys(raw.data).sort()).toEqual(["deletionEnabled", "ownedCount", "ownedSearchCap", "redirectHref", "rows"]);
      expect(raw.data.ownedSearchCap).toBe(5);
      expect(raw.data.deletionEnabled).toBe(true);
      expect(JSON.stringify(raw)).not.toContain("buyer@example.com");
      expect(JSON.stringify(raw)).not.toContain("realtor@example.com");
      if (role === "removed" || role === "nonmember") {
        expect(raw.data.rows).toEqual([]);
        expect(raw.data.ownedCount).toBe(0);
        expect(raw.data.redirectHref).toBeNull();
        continue;
      }
      expect(raw.data.rows).toHaveLength(1);
      const row = raw.data.rows[0];
      expect(row).toMatchObject({ searchId: f.searchId, name: "Fixture search", role, owned: role === "buyer", homeCount: 1 });
      expect(row).not.toHaveProperty("deletion");
      expect(row).not.toHaveProperty("buyer");
      expect(row).not.toHaveProperty("realtors");
      expect(row.actions.map((action: { key: string }) => action.key)).toEqual(role === "buyer"
        ? ["open", "open-new-tab", "rename", "invite", "delete"]
        : ["open", "open-new-tab", "leave"]);
      if (role === "family") expect(row).not.toHaveProperty("sentIntentCount");
      else expect(row.sentIntentCount).toBe(0);
      expect(raw.data.ownedCount).toBe(role === "buyer" ? 1 : 0);
      expect(raw.data.redirectHref).toBe(role === "buyer" ? `/s/${f.searchId}` : null);
    }
  });

  it("uses display names or role labels without leaking email local parts", async () => {
    const f = await apiFixture(), { GET } = await collectionApi();
    await f.db.update(user).set({ name: "  ", email: "BUYER_LOCALPART_CANARY@example.com" }).where(eq(user.id, f.actors.buyer.userId));
    await f.db.update(user).set({ name: "", email: "AGENT_LOCALPART_CANARY@example.com" }).where(eq(user.id, f.actors.realtor.userId));
    const read = async () => {
      const response = await GET(new Request("http://localhost:3000/api/v1/searches", {
        headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors.partner.cookie },
      }));
      expect(response.status).toBe(200);
      const raw = await response.json();
      expect(JSON.stringify(raw)).not.toContain("LOCALPART_CANARY");
      return raw.data.rows[0];
    };
    expect(await read()).toMatchObject({ sharedBy: "the buyer", realtorName: "your buyer's agent" });
    await f.db.update(user).set({ name: "Rae Ortiz" }).where(eq(user.id, f.actors.buyer.userId));
    await f.db.update(user).set({ name: "Pat Lee" }).where(eq(user.id, f.actors.realtor.userId));
    expect(await read()).toMatchObject({ sharedBy: "Rae", realtorName: "Pat" });
  });

  it("keeps shared ordering, owned root count and JSON redirect hints without mutating search data", async () => {
    const f = await apiFixture();
    expect((await readList(f)).redirectHref).toBe(`/s/${f.searchId}`);
    expect((await readList(f, "buyer", "?left=1")).redirectHref).toBeNull();
    for (const query of ["?left=0", "?left=1&left=1", "?future=ignored"]) {
      expect((await readList(f, "buyer", query)).redirectHref).toBe(`/s/${f.searchId}`);
    }
    const newer = await createSearch(f.actors.buyer.userId, "New owned");
    const sharedA = await createSearch(f.actors.nonmember.userId, "Older shared");
    const sharedB = await createSearch(f.actors.nonmember.userId, "Newer shared");
    if (!newer.ok || !sharedA.ok || !sharedB.ok) throw new Error("fixture creation failed");
    await f.db.update(searches).set({ createdAt: new Date("2026-01-01") }).where(eq(searches.id, f.searchId));
    for (const [searchId, createdAt] of [[sharedA.searchId, new Date("2026-02-01")], [sharedB.searchId, new Date("2026-03-01")]] as const) {
      await f.db.insert(memberships).values({ searchId, userId: f.actors.buyer.userId, role: "partner", createdAt });
    }
    const before = await domainState(f);
    const data = await readList(f);
    expect(data.rows.map((row: { searchId: string }) => row.searchId)).toEqual([newer.searchId, f.searchId, sharedB.searchId, sharedA.searchId]);
    expect(data.ownedCount).toBe(2);
    expect(data.redirectHref).toBeNull();
    expect(await domainState(f)).toEqual(before);
  });

  it("omits family offer state from the raw wire while the other roles see the real sent count", async () => {
    const f = await apiFixture();
    await f.db.insert(offerIntents).values({ searchId: f.searchId, homeId: f.homeId,
      createdByUserId: f.actors.buyer.userId, offerPriceCents: 45_000_000, status: "sent", sentAt: new Date(),
      note: "PRIVATE_OFFER_CANARY" });
    for (const role of ["buyer", "partner", "realtor", "family"] as const) {
      const data = await readList(f, role);
      const row = data.rows[0];
      expect(Object.keys(row).sort()).toEqual(["searchId", "name", "role", "owned", "homeCount", "sharedBy", "realtorName", "onDeal", "home", "actions",
        ...(role === "family" ? [] : ["sentIntentCount"])].sort());
      expect(Object.keys(row.home).sort()).toEqual(["street", "source", "imageUrl", "cover"].sort());
      expect(JSON.stringify(row)).not.toContain("PRIVATE_OFFER_CANARY");
      if (role === "family") expect(row).not.toHaveProperty("sentIntentCount");
      else expect(row.sentIntentCount).toBe(1);
    }
  });

  it("returns recovery-only rows even with the flag off and never reads fenced card contents", async () => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture();
    const scheduled = await deletion.scheduleSearchDeletion({ userId: f.actors.buyer.userId, sessionCreatedAt: new Date() }, f.searchId, "Fixture search", crypto.randomUUID());
    expect(scheduled.ok).toBe(true);
    vi.stubEnv("TRUST_DELETION_ENABLED", "false");
    const spy = vi.spyOn(cardReader, "loadSearchCards");
    const before = await domainState(f);
    for (const role of ["buyer", "partner", "realtor", "family"] as const) {
      const data = await readList(f, role);
      expect(data.deletionEnabled).toBe(false);
      expect(data.redirectHref).toBeNull();
      const row = data.rows[0];
      expect(Object.keys(row).sort()).toEqual(["searchId", "role", "owned", "actions", "deletion"].sort());
      expect(row.actions).toEqual(role === "buyer" ? [{ key: "open", href: `/s/${f.searchId}` }] : []);
      expect(Object.keys(row.deletion).sort()).toEqual(role === "buyer"
        ? ["buyer", "requestedAt", "purgeAfter", "state", "name", "canUndo", "delayed"].sort() : ["buyer", "requestedAt"]);
      expect(data.ownedCount).toBe(role === "buyer" ? 1 : 0);
    }
    expect(spy.mock.calls.every(([rows]) => rows.length === 0)).toBe(true);
    expect(await domainState(f)).toEqual(before);
  });

  it.each(["removed", "re-roled", "fenced"] as const)("omits a row %s after its supplemental card read", async transition => {
    const f = await apiFixture();
    const actual = cardReader.loadSearchCards;
    vi.spyOn(cardReader, "loadSearchCards").mockImplementationOnce(async (...args) => {
      const cards = await actual(...args);
      if (transition === "fenced") {
        await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
      } else {
        await f.db.update(memberships).set(transition === "removed" ? { removedAt: new Date() } : { role: "family" })
          .where(and(eq(memberships.searchId, f.searchId), eq(memberships.userId, f.actors.partner.userId)));
      }
      return cards;
    });
    expect((await readList(f, "partner")).rows).toEqual([]);
  });

  it.each(["undone", "rescheduled"] as const)("drops a recovery row %s while its status is being read", async transition => {
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const f = await apiFixture();
    const actor = { userId: f.actors.buyer.userId, sessionCreatedAt: new Date() };
    const first = await deletion.scheduleSearchDeletion(actor, f.searchId, "Fixture search", crypto.randomUUID());
    expect(first.ok).toBe(true);
    const [before] = await f.db.select().from(searches).where(eq(searches.id, f.searchId));
    const actual = deletion.getSearchDeletionStatus;
    vi.spyOn(deletion, "getSearchDeletionStatus").mockImplementationOnce(async (...args) => {
      const stale = await actual(...args);
      expect(stale).toMatchObject({ buyer: true, canUndo: true });
      expect(await deletion.undoSearchDeletion(actor, f.searchId)).toEqual({ ok: true });
      if (transition === "rescheduled") {
        expect((await deletion.scheduleSearchDeletion(actor, f.searchId, "Fixture search", crypto.randomUUID())).ok).toBe(true);
      }
      return stale;
    });
    expect((await readList(f)).rows).toEqual([]);
    const [after] = await f.db.select().from(searches).where(eq(searches.id, f.searchId));
    expect(after.deletionRequestId).not.toBe(before.deletionRequestId);
    const fresh = (await readList(f)).rows[0];
    if (transition === "undone") {
      expect(after.deletionRequestId).toBeNull();
      expect(fresh).toMatchObject({ name: "Fixture search", homeCount: 1 });
      expect(fresh).not.toHaveProperty("deletion");
    } else {
      const status = await actual(actor.userId, f.searchId);
      expect(fresh.deletion).toMatchObject({ buyer: true, canUndo: true,
        requestedAt: status!.requestedAt.toISOString(), purgeAfter: status!.purgeAfter.toISOString() });
    }
  });
});
