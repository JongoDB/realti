import { asc, eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importHomesAction, saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { censusFetch } from "../../app/s/[searchId]/homes/census-transport";
import { getHome, listHomes, saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md and docs/specs/ci-hardening.md · RLT-28 — post-response home resolution", () => {
  let actor: string, search: string, callbacks: (() => Promise<void>)[];
  beforeEach(async () => {
    const { mailer } = await resetApp();
    actor = (await insertUser("actions@example.com")).id;
    const created = await createSearch(actor, "Actions");
    if (!created.ok) throw new Error("search");
    search = created.searchId;
    await signIn("actions@example.com", mailer);
    callbacks = [];
    vi.mocked(after).mockImplementation(callback => { callbacks.push(callback as () => Promise<void>); });
    vi.spyOn(await import("../../app/s/[searchId]/homes/census-transport"), "censusFetch").mockResolvedValue(fixtureFetch("split"));
    const { e2ePropertyFactsFetch } = await import("../../app/s/[searchId]/homes/e2e-property-facts-fetch");
    vi.spyOn(await import("../../app/s/[searchId]/homes/property-facts-transport"), "propertyFactsDeps").mockResolvedValue({ fetchImpl: e2ePropertyFactsFetch });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  function form(homeId?: string) {
    const data = new FormData();
    data.set("searchId", search);
    if (homeId) data.set("homeId", homeId);
    data.set("url", "https://example.com/public-hall");
    for (const [key, value] of Object.entries(publicAddress)) data.set(key, value);
    return data;
  }
  it("commits add-home and registers after without starting Census; only successful changed addresses schedule", async () => {
    const fetchImpl = vi.fn(fixtureFetch("split"));
    vi.mocked(censusFetch).mockResolvedValue(fetchImpl);
    const saved = await saveHomeAction(null, form());
    expect(saved?.ok).toBe(true);
    if (!saved?.ok || !saved.homeId) throw new Error("save");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(callbacks).toHaveLength(1);
    await listHomes(actor, search);
    expect(fetchImpl).not.toHaveBeenCalled();
    await callbacks.shift()!();
    expect(fetchImpl).toHaveBeenCalledOnce();
    // Read the persisted row directly: no home detail read has run to repair a missed callback.
    const [written] = await getDb().select().from(homes).where(eq(homes.id, saved.homeId));
    expect(written.jurisdictionLookup?.status).toBe("resolved");
    expect(written.elementarySchoolDistrictGeoid).toBe("0406300");
    const unchanged = form(saved.homeId);
    unchanged.set("price", "500000");
    unchanged.set("city", " Philadelphia ");
    await updateHomeAction(null, unchanged);
    expect(callbacks).toHaveLength(0);
    await saveHomeAction(null, form());
    expect(callbacks).toHaveLength(0);
    const changed = form(saved.homeId);
    changed.set("addressLine", "200 W Washington St");
    await updateHomeAction(null, changed);
    expect(callbacks).toHaveLength(1);
    const cleared = await getHome(actor, search, saved.homeId);
    expect(cleared.ok && cleared.home.jurisdictions.countyFips).toBeNull();
  });
  it.each(["production", "preview"])("rejects Census transport selection before saving a home in %s (RLT-108)", async environment => {
    vi.stubEnv("E2E", "1");
    vi.stubEnv("VERCEL_ENV", environment);
    const { censusFetch: selectTransport } = await vi.importActual<typeof import("../../app/s/[searchId]/homes/census-transport")>("../../app/s/[searchId]/homes/census-transport");
    vi.mocked(censusFetch).mockImplementationOnce(selectTransport);

    await expect(saveHomeAction(null, form())).rejects.toThrow("E2E");
    vi.stubEnv("VERCEL_ENV", undefined);

    const saved = await getDb().select({ id: homes.id }).from(homes).where(eq(homes.searchId, search));
    expect(saved).toHaveLength(0);
    expect(callbacks).toHaveLength(0);
  });
  it("repairs a missed callback once and reuses the persisted result", async () => {
    const saved = await saveHome(actor, search, { url: "https://example.com/repair", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    const fetchImpl = vi.fn(fixtureFetch());
    // A skipped callback is repaired through the same helper used by the detail page.
    await resolveHome(actor, search, saved.homeId, { fetchImpl });
    await resolveHome(actor, search, saved.homeId, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("schedules bulk lookups in one after callback, serializes HTTP and stops at the first shared cooldown", async () => {
    vi.stubEnv("E2E", "1");
    const data = new FormData();
    data.set("searchId", search);
    data.set("links", [e2eListings.read, e2eListings.second, e2eListings.blocked].join("\n"));
    let release!: (response: Response) => void;
    const fetchImpl = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }))
      .mockImplementation(async () => new Response("", { status: 429, headers: { "Retry-After": "900" } }));
    vi.mocked(censusFetch).mockResolvedValue(fetchImpl);
    expect((await importHomesAction(null, data))?.ok).toBe(true);
    expect(callbacks).toHaveLength(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    const saved = await getDb().select().from(homes).orderBy(asc(homes.createdAt));
    expect(saved).toHaveLength(3);
    const running = callbacks[0]();
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    release(await fixtureFetch()("https://unused.test"));
    await running;
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const rows = await getDb().select().from(homes).orderBy(asc(homes.createdAt));
    expect(rows[0].jurisdictionLookup?.status).toBe("resolved");
    expect(rows[1].jurisdictionLookup?.errorCode).toBe("http_429");
    expect(rows[2].jurisdictionLookup).toBeNull();
  });

});
