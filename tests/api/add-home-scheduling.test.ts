import { eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importHomesAction, saveHomeAction } from "../../app/s/[searchId]/homes/actions";
import { censusFetch } from "../../app/s/[searchId]/homes/census-transport";
import { e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import { e2ePropertyFactsFetch } from "../../app/s/[searchId]/homes/e2e-property-facts-fetch";
import { propertyFactsDeps } from "../../app/s/[searchId]/homes/property-facts-transport";
import { homes, propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import * as census from "../../lib/jurisdictions/resolve-home";
import * as facts from "../../lib/property-facts/resolve-home";
import { nextNodeRequest } from "../helpers/next-node-request";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";
import { apiFixture } from "./fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../app/s/[searchId]/homes/census-transport", () => ({ censusFetch: vi.fn() }));
vi.mock("../../app/s/[searchId]/homes/property-facts-transport", () => ({ propertyFactsDeps: vi.fn() }));

type Client = "browser" | "native";
type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type SaveResult = { ok: true; homeId: string } | { ok: false; code: string; homeId?: string };
type AfterCallback = () => Promise<void>;
const clients = ["browser", "native"] as const;
let callbacks: AfterCallback[];
let censusIO: ReturnType<typeof vi.fn<typeof fetch>>;
let propertyIO: ReturnType<typeof vi.fn<typeof fetch>>;
let propertyDeps: facts.PropertyFactsDeps;

function form(f: Fixture, values: Record<string, string>) {
  const data = new FormData(); data.set("searchId", f.searchId);
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}
function request(f: Fixture, suffix: string, input: unknown) {
  return nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes${suffix}`, {
    method: "POST", headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors.partner.cookie, "content-type": "application/json" },
  }), [new TextEncoder().encode(JSON.stringify(input))]);
}
const context = (f: Fixture) => ({ params: Promise.resolve({ searchId: f.searchId }) });
const saveInput = (url = "https://example.com/scheduling") => ({ url, facts: { ...publicAddress, beds: 3, priceCents: 43_990_000 } });
async function save(client: Client, f: Fixture, input = saveInput(), expectedStatus = 200): Promise<SaveResult> {
  if (client === "browser") {
    setTestRequestHeaders(new Headers({ cookie: f.actors.partner.cookie }));
    const result = await saveHomeAction(null, form(f, { url: input.url, ...publicAddress, beds: String(input.facts.beds), price: "439,900" }));
    if (!result) throw new Error("browser_save_result_missing");
    return result;
  }
  const { POST } = await import("../../app/api/v1/searches/[searchId]/homes/route");
  expect(POST, "99e exposes the actual save POST").toBeTypeOf("function");
  const response = await POST(request(f, "", input), context(f));
  expect(response.status).toBe(expectedStatus);
  const raw = await response.json() as { ok: true; data: { homeId: string } } | { ok: false; code: string; homeId?: string };
  return raw.ok ? { ok: true, homeId: raw.data.homeId } : raw;
}
async function bulk(client: Client, f: Fixture, links: string) {
  if (client === "browser") {
    setTestRequestHeaders(new Headers({ cookie: f.actors.partner.cookie }));
    const result = await importHomesAction(null, form(f, { links }));
    if (!result?.ok) throw new Error(result?.code ?? "browser_import_result_missing");
    return result.href;
  }
  const { POST } = await import("../../app/api/v1/searches/[searchId]/homes/import/route");
  const response = await POST(request(f, "/import", { links }), context(f));
  expect(response.status).toBe(200);
  const raw = await response.json() as { ok: true; data: { href: string; added: number; already: number } };
  expect(raw).toMatchObject({ ok: true, data: { added: 3, already: 1 } });
  return raw.data.href;
}
async function savedRow(f: Fixture, id: string) {
  return (await f.db.select().from(homes).where(eq(homes.id, id)))[0];
}

describe("docs/specs/native-apps.md — 99e actual Server Action and API scheduling parity", () => {
  beforeEach(() => {
    callbacks = [];
    vi.mocked(after).mockReset().mockImplementation(callback => { callbacks.push(callback as AfterCallback); });
    vi.mocked(revalidatePath).mockClear();
    censusIO = vi.fn<typeof fetch>(fixtureFetch());
    propertyIO = vi.fn<typeof fetch>(e2ePropertyFactsFetch);
    propertyDeps = { sources: [], fetchImpl: propertyIO };
    vi.mocked(censusFetch).mockReset().mockResolvedValue(censusIO);
    vi.mocked(propertyFactsDeps).mockReset().mockImplementation(async () => propertyDeps);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.mocked(after).mockReset(); });

  it.each(clients)("%s save commits before deferred Census, then feeds its persisted context to the real facts engine", async client => {
    const f = await apiFixture();
    propertyDeps = { fetchImpl: propertyIO };
    const scheduled = vi.spyOn(census, "scheduleHomeResolution");
    const actualEnsure = facts.ensureHomeFacts;
    const ensure = vi.spyOn(facts, "ensureHomeFacts").mockImplementation(async (actor, searchId, homeId, deps) => {
      expect(await savedRow(f, homeId)).toMatchObject({ countyFips: "42101", jurisdictionLookup: { status: "resolved" } });
      await actualEnsure(actor, searchId, homeId, deps);
    });
    const result = await save(client, f);
    expect(result.ok).toBe(true); if (!result.ok) throw new Error(result.code);
    expect(await savedRow(f, result.homeId)).toMatchObject({ savedByUserId: f.actors.partner.userId, countyFips: null, jurisdictionLookup: null });
    expect(vi.mocked(censusFetch)).toHaveBeenCalledOnce();
    expect(vi.mocked(propertyFactsDeps)).toHaveBeenCalledOnce();
    expect(scheduled).toHaveBeenCalledExactlyOnceWith(after, f.actors.partner.userId, f.searchId, result.homeId, { fetchImpl: censusIO }, expect.any(Function));
    expect(callbacks).toHaveLength(1); expect(censusIO).not.toHaveBeenCalled();
    expect(propertyIO).not.toHaveBeenCalled(); expect(ensure).not.toHaveBeenCalled();
    await callbacks.shift()!();
    expect(censusIO).toHaveBeenCalledOnce();
    expect(ensure).toHaveBeenCalledExactlyOnceWith(f.actors.partner.userId, f.searchId, result.homeId, propertyDeps);
    expect(propertyIO).toHaveBeenCalled();
    expect((await f.db.select().from(propertyFactSources).where(eq(propertyFactSources.homeId, result.homeId))).some(row => row.status === "ready" && row.checkedAt !== null && row.attemptId === null)).toBe(true);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(clients)("%s passes all four skip statuses and the other statuses through the actual registered facts callback", async client => {
    const f = await apiFixture(), scheduled = vi.spyOn(census, "scheduleHomeResolution");
    const ensure = vi.spyOn(facts, "ensureHomeFacts");
    const result = await save(client, f);
    if (!result.ok) throw new Error(result.code);
    const callback = scheduled.mock.calls[0]?.[5];
    expect(callback).toBeTypeOf("function");
    // These are the callbacks supplied by the actual SA/API, not fabricated
    // successes from a mocked resolver. Real engine flushing is proven above.
    for (const status of ["denied", "raced", "interrupted", "pending"] as const) {
      ensure.mockClear();
      await callback!(result.homeId, { status });
      expect(ensure, status).not.toHaveBeenCalled();
    }
    for (const status of ["skipped", "resolved", "partial", "no_match", "ambiguous", "unavailable", "insufficient_address"] as const) {
      ensure.mockClear();
      await callback!(result.homeId, { status });
      expect(ensure, status).toHaveBeenCalledExactlyOnceWith(f.actors.partner.userId, f.searchId, result.homeId, propertyDeps);
    }
    expect(censusIO).not.toHaveBeenCalled(); expect(propertyIO).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(clients)("%s never schedules or invalidates duplicate and rejected saves", async client => {
    const f = await apiFixture();
    const first = await save(client, f);
    if (!first.ok) throw new Error(first.code);
    callbacks = []; vi.mocked(after).mockClear();
    expect(await save(client, f, saveInput(), 409)).toMatchObject({ ok: false, code: "duplicate_home", homeId: first.homeId });
    expect(await save(client, f, saveInput("http://example.com/rejected"), 400)).toMatchObject({ ok: false, code: "https_required" });
    expect(callbacks).toEqual([]); expect(after).not.toHaveBeenCalled();
    expect(censusIO).not.toHaveBeenCalled(); expect(propertyIO).not.toHaveBeenCalled();
    expect(await f.db.select().from(homes)).toHaveLength(2);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(clients.flatMap(client => (["census", "facts"] as const).map(factory => ({ client, factory }))))("$client rejects $factory configuration before any home commit or deferred work", async ({ client, factory }) => {
    const f = await apiFixture(), before = await f.db.select().from(homes);
    const selected = factory === "census" ? vi.mocked(censusFetch) : vi.mocked(propertyFactsDeps);
    selected.mockRejectedValueOnce(new Error("private_configuration_canary"));
    if (client === "browser") await expect(save(client, f)).rejects.toThrow("private_configuration_canary");
    else expect(await save(client, f, saveInput(), 500)).toEqual({ ok: false, code: "server_error" });
    expect(await f.db.select().from(homes)).toEqual(before);
    expect(callbacks).toEqual([]); expect(after).not.toHaveBeenCalled();
    expect(censusIO).not.toHaveBeenCalled(); expect(propertyIO).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(clients)("%s import rejects Census configuration before adding homes or selecting property dependencies", async client => {
    const f = await apiFixture(), before = await f.db.select().from(homes);
    vi.mocked(censusFetch).mockRejectedValueOnce(new Error("private_import_configuration_canary"));
    if (client === "browser") {
      await expect(bulk(client, f, "https://example.com/import-configuration")).rejects.toThrow("private_import_configuration_canary");
    } else {
      const { POST } = await import("../../app/api/v1/searches/[searchId]/homes/import/route");
      const response = await POST(request(f, "/import", { links: "https://example.com/import-configuration" }), context(f));
      expect(response.status).toBe(500); expect(await response.json()).toEqual({ ok: false, code: "server_error" });
    }
    expect(await f.db.select().from(homes)).toEqual(before);
    expect(callbacks).toEqual([]); expect(after).not.toHaveBeenCalled();
    expect(propertyFactsDeps).not.toHaveBeenCalled(); expect(propertyIO).not.toHaveBeenCalled(); expect(censusIO).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(clients)("%s import schedules only new IDs in one serial Census pass, stops on 429, and never starts facts", async client => {
    vi.stubEnv("E2E", "1");
    const f = await apiFixture();
    const duplicate = await saveHome(f.actors.partner.userId, f.searchId, { url: e2eListings.different });
    if (!duplicate.ok) throw new Error(duplicate.code);
    const scheduled = vi.spyOn(census, "scheduleHomeResolutions"), ensure = vi.spyOn(facts, "ensureHomeFacts");
    let release!: (response: Response) => void;
    let active = 0, peak = 0;
    censusIO.mockImplementation(async () => {
      active++; peak = Math.max(peak, active);
      try {
        if (censusIO.mock.calls.length === 1) return await new Promise<Response>(resolve => { release = resolve; });
        return new Response("", { status: 429, headers: { "Retry-After": "900" } });
      } finally { active--; }
    });
    const href = await bulk(client, f, [e2eListings.different, e2eListings.read, e2eListings.second, e2eListings.blocked].join("\n"));
    expect(decodeURIComponent(href)).toContain("3 added. 1 already saved.");
    expect(callbacks).toHaveLength(1); expect(after).toHaveBeenCalledOnce();
    expect(censusIO).not.toHaveBeenCalled(); expect(propertyFactsDeps).not.toHaveBeenCalled();
    const ids = scheduled.mock.calls[0]?.[3];
    expect(ids).toHaveLength(3); expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain(duplicate.homeId); expect(ids).not.toContain(f.homeId);
    expect(scheduled).toHaveBeenCalledExactlyOnceWith(after, f.actors.partner.userId, f.searchId, ids, { fetchImpl: censusIO });
    const added = await f.db.select().from(homes).where(inArray(homes.id, [...ids!]));
    expect(added).toHaveLength(3); expect(added.every(row => row.savedByUserId === f.actors.partner.userId)).toBe(true);
    const running = callbacks.shift()!();
    try { await vi.waitFor(() => expect(censusIO).toHaveBeenCalledOnce()); }
    finally { if (release) release(await fixtureFetch()("https://unused.test")); }
    await running;
    expect(censusIO).toHaveBeenCalledTimes(2); expect(peak).toBe(1);
    expect(await savedRow(f, ids![0])).toMatchObject({ jurisdictionLookup: { status: "resolved" } });
    expect(await savedRow(f, ids![1])).toMatchObject({ jurisdictionLookup: { errorCode: "http_429" } });
    expect((await savedRow(f, ids![2])).jurisdictionLookup).toBeNull();
    expect((await savedRow(f, duplicate.homeId)).jurisdictionLookup).toBeNull();
    expect(ensure).not.toHaveBeenCalled(); expect(propertyFactsDeps).not.toHaveBeenCalled(); expect(propertyIO).not.toHaveBeenCalled();
    expect(await f.db.select().from(propertyFactSources).where(inArray(propertyFactSources.homeId, [...ids!]))).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
