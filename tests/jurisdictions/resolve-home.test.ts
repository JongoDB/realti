import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { homes } from "../../lib/db/schema";
import { getDb } from "../../lib/db/client";
import { getHome, saveHome, updateHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md — Jurisdictions (RLT-35)", () => {
  let actor: string, search: string, home: string;
  beforeEach(async () => {
    await resetApp();
    actor = (await insertUser("jurisdictions@example.com")).id;
    const created = await createSearch(actor, "Jurisdictions");
    if (!created.ok) throw new Error("search");
    search = created.searchId;
    const saved = await saveHome(actor, search, { url: "https://example.com/city-hall", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    home = saved.homeId;
  });

  it("resolves required facts with split school coverage and optional place without blocking add-home", async () => {
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    let release!: (response: Response) => void;
    const transport = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const resolving = resolveHome(actor, search, home, { fetchImpl: transport });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledOnce());
    const pending = await getHome(actor, search, home);
    expect(pending.ok && pending.home.jurisdictions.lookup?.status).toBe("pending");
    release(await fixtureFetch("split")("https://unused.test"));
    await resolving;
    const detail = await getHome(actor, search, home);
    expect(detail.ok && detail.home.jurisdictions).toMatchObject({
      stateFips: "04", elementarySchoolDistrictGeoid: "0406300", secondarySchoolDistrictGeoid: "0406330",
      unifiedSchoolDistrictGeoid: null, placeGeoid: null, lookup: { status: "resolved", placeStatus: "not_in_place" },
    });
    expect(JSON.stringify(detail)).not.toContain("attemptId");
    expect(JSON.stringify(detail)).not.toContain("leaseUntil");
  });

  it("masks old-writer address changes immediately and discards an A response after B", async () => {
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    await resolveHome(actor, search, home, { fetchImpl: fixtureFetch() });
    await getDb().execute(sql`update homes set address_line = '200 W Washington St', city = 'Phoenix', state = 'AZ', zip = '85003' where id = ${home}`);
    const masked = await getHome(actor, search, home);
    expect(masked.ok && masked.home.jurisdictions.countyFips).toBeNull();
    let release!: (response: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const a = resolveHome(actor, search, home, { fetchImpl });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    await updateHome(actor, search, home, { addressLine: publicAddress.addressLine, city: "Philadelphia", state: "PA", zip: "19107" });
    await resolveHome(actor, search, home, { fetchImpl: fixtureFetch() });
    release(await fixtureFetch("split")("https://unused.test"));
    expect((await a).status).toBe("raced");
    const current = await getHome(actor, search, home);
    expect(current.ok && current.home.jurisdictions.countyFips).toBe("42101");
  });

  it("keeps saves successful on errors, clears facts, honors cooldown and rechecks authorization", async () => {
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    const fetchImpl = vi.fn(async () => new Response("", { status: 429, headers: { "Retry-After": "3600" } }));
    await resolveHome(actor, search, home, { fetchImpl });
    const detail = await getHome(actor, search, home);
    expect(detail.ok && detail.home.jurisdictions).toMatchObject({ countyFips: null, jurisdictionState: null, lookup: { status: "unavailable", placeStatus: "unavailable", errorCode: "http_429" } });
    await resolveHome(actor, search, home, { fetchImpl });
    await resolveHome(null, search, home, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect((await getDb().select().from(homes).where(eq(homes.id, home)))[0].state).toBe("PA");
  });
});

describe("docs/specs/deal-model.md — jurisdiction lease recovery", () => {
  it("coalesces concurrent claims, expires interrupted leases and does not refresh successful results", async () => {
    await resetApp();
    const actor = (await insertUser("lease@example.com")).id;
    const search = await createSearch(actor, "Lease");
    if (!search.ok) throw new Error("search");
    const saved = await saveHome(actor, search.searchId, { url: "https://example.com/lease", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    const { newLookup, addressKey } = await import("../../lib/jurisdictions/model");
    await getDb().update(homes).set({ jurisdictionAddressKey: addressKey(publicAddress), jurisdictionLookup: { ...newLookup(0), attemptId: "interrupted", leaseUntil: new Date(10000).toISOString() } }).where(eq(homes.id, saved.homeId));
    const fetchImpl = vi.fn(fixtureFetch());
    expect((await resolveHome(actor, search.searchId, saved.homeId, { fetchImpl, now: () => 9999 })).status).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
    await Promise.all([resolveHome(actor, search.searchId, saved.homeId, { fetchImpl, now: () => 10001 }), resolveHome(actor, search.searchId, saved.homeId, { fetchImpl, now: () => 10001 })]);
    expect(fetchImpl).toHaveBeenCalledOnce();
    await resolveHome(actor, search.searchId, saved.homeId, { fetchImpl, now: () => 1000000000000 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("discards raw-equivalent address edits and skips callbacks for removed members", async () => {
    await resetApp();
    const actor = (await insertUser("fence@example.com")).id;
    const search = await createSearch(actor, "Fence");
    if (!search.ok) throw new Error("search");
    const saved = await saveHome(actor, search.searchId, { url: "https://example.com/fence", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    const { resolveHome, scheduleHomeResolution } = await import("../../lib/jurisdictions/resolve-home");
    let release!: (response: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const running = resolveHome(actor, search.searchId, saved.homeId, { fetchImpl });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    await getDb().execute(sql`update homes set city = ' Philadelphia ' where id = ${saved.homeId}`);
    release(await fixtureFetch()("https://unused.test"));
    expect((await running).status).toBe("raced");
    await getDb().execute(sql`update memberships set removed_at = now() where user_id = ${actor}`);
    const callbacks: (() => Promise<void>)[] = [];
    scheduleHomeResolution(callback => callbacks.push(callback), actor, search.searchId, saved.homeId, { fetchImpl });
    await callbacks[0]();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});


describe("docs/specs/deal-model.md — membership fence during lookup", () => {
  it("discards the response when membership is removed while HTTP is in flight", async () => {
    await resetApp();
    const actor = (await insertUser("removed-in-flight@example.com")).id;
    const search = await createSearch(actor, "Removed in flight");
    if (!search.ok) throw new Error("search");
    const saved = await saveHome(actor, search.searchId, { url: "https://example.com/removed-in-flight", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    let release!: (response: Response) => void;
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise<Response>(resolve => { release = resolve; }));
    const resolving = resolveHome(actor, search.searchId, saved.homeId, { fetchImpl });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    await getDb().execute(sql`update memberships set removed_at = now() where user_id = ${actor}`);
    release(await fixtureFetch()("https://unused.test"));
    expect((await resolving).status).toBe("raced");
    const [row] = await getDb().select().from(homes).where(eq(homes.id, saved.homeId));
    expect(row.countyFips).toBeNull();
    expect(row.geocodeLatitude).toBeNull();
    expect(row.jurisdictionLookup?.status).toBe("pending");
  });
});
