import { after } from "next/server";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { getHome, listHomes } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";
import { saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";

describe("docs/specs/property-facts.md — add/edit and render fences", () => {
  let actor: string, searchId: string, callbacks: (() => Promise<void>)[];
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    const { mailer } = await resetApp();
    actor = (await insertUser("facts-actions@example.com")).id;
    const created = await createSearch(actor, "Facts");
    if (!created.ok) throw new Error("search");
    searchId = created.searchId;
    await signIn("facts-actions@example.com", mailer);
    callbacks = [];
    vi.mocked(after).mockImplementation(callback => callbacks.push(callback as () => Promise<void>));
    vi.spyOn(await import("../../app/s/[searchId]/homes/census-transport"), "censusFetch").mockResolvedValue(fixtureFetch());
    const { e2ePropertyFactsFetch } = await import("../../app/s/[searchId]/homes/e2e-property-facts-fetch");
    vi.spyOn(await import("../../app/s/[searchId]/homes/property-facts-transport"), "propertyFactsDeps").mockResolvedValue({ fetchImpl: e2ePropertyFactsFetch });
  });
  function form(homeId?: string) {
    const data = new FormData();
    data.set("searchId", searchId); data.set("url", "https://example.com/facts-action");
    if (homeId) data.set("homeId", homeId);
    for (const [key, value] of Object.entries(publicAddress)) data.set(key, value);
    return data;
  }
  it("flushes one add and one address-edit callback with persisted Census context before each facts call", async () => {
    const observations: (string | null)[] = [];
    const engine = await import("../../lib/property-facts/resolve-home");
    const original = engine.ensureHomeFacts;
    const ensure = vi.spyOn(engine, "ensureHomeFacts").mockImplementation(async (id, search, home, deps) => {
      const [row] = await getDb().select().from(homes).where(eq(homes.id, home));
      observations.push(row.countyFips);
      expect(row.jurisdictionLookup?.status).toBe("resolved");
      await original(id, search, home, deps);
    });
    try {
      const saved = await saveHomeAction(null, form());
      if (!saved?.ok || !saved.homeId) throw new Error("save");
      expect(callbacks).toHaveLength(1); expect(observations).toEqual([]);
      await callbacks.shift()!(); expect(observations).toEqual(["42101"]);
      const edit = form(saved.homeId); edit.set("addressLine", "200 W Washington St");
      await updateHomeAction(null, edit);
      expect(callbacks).toHaveLength(1);
      await callbacks.shift()!(); expect(observations).toEqual(["42101", "42101"]);
      await listHomes(actor, searchId); await getHome(actor, searchId, saved.homeId);
      expect(observations).toHaveLength(2);
      await saveHomeAction(null, form());
      await updateHomeAction(null, edit);
      expect(callbacks).toHaveLength(0);
      expect(ensure).toHaveBeenCalledTimes(2);
    } finally { ensure.mockRestore(); }
  });
  it("refuses invalid fixture configuration before a home is saved", async () => {
    const transport = await import("../../app/s/[searchId]/homes/property-facts-transport");
    const deps = vi.spyOn(transport, "propertyFactsDeps").mockRejectedValue(new Error("local_e2e_only"));
    try {
      await expect(saveHomeAction(null, form())).rejects.toThrow("local_e2e_only");
      expect(await getDb().select().from(homes)).toHaveLength(0);
      expect(callbacks).toHaveLength(0);
    } finally { deps.mockRestore(); }
  });
  it("polls persisted DTOs without scheduling or network and enforces home scope", async () => {
    const saved = await saveHomeAction(null, form());
    if (!saved?.ok || !saved.homeId) throw new Error("save");
    await callbacks.shift()!();
    const fetchImpl = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected network"));
    const ensure = vi.spyOn(await import("../../lib/property-facts/resolve-home"), "ensureHomeFacts");
    const { readPropertyFactsAction } = await import("../../app/s/[searchId]/homes/[homeId]/property-facts-actions");
    try {
      const result = await readPropertyFactsAction(searchId, saved.homeId);
      expect(result.ok).toBe(true);
      expect(JSON.stringify(result)).toContain("Parcel ID");
      expect(JSON.stringify(result)).not.toMatch(/geocodeLatitude|geocodeLongitude|attemptId|leaseUntil|inputKey/);
      expect((await readPropertyFactsAction(crypto.randomUUID(), saved.homeId)).ok).toBe(false);
      expect((await readPropertyFactsAction(searchId, crypto.randomUUID())).ok).toBe(false);
      expect(callbacks).toHaveLength(0);
      expect(ensure).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { ensure.mockRestore(); fetchImpl.mockRestore(); }
  });
  it("keeps catch-and-log detail rendering and skips facts after a thrown Census repair", async () => {
    const saved = await saveHomeAction(null, form());
    if (!saved?.ok || !saved.homeId) throw new Error("save");
    callbacks.length = 0;
    const repair = vi.spyOn(await import("../../lib/jurisdictions/resolve-home"), "resolveHome").mockRejectedValue(new Error("private address payload"));
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const html = renderToStaticMarkup(await HomeDetailPage({ params: Promise.resolve({ searchId, homeId: saved.homeId }), searchParams: Promise.resolve({}) }));
      expect(html).toContain(publicAddress.addressLine);
      expect(html).toContain("Property facts");
      expect(html).not.toContain("private address payload");
      expect(callbacks).toHaveLength(0);
      expect(log).toHaveBeenCalledOnce();
      expect(JSON.parse(log.mock.calls[0][0])).toEqual({ homeId: saved.homeId, status: "unavailable", elapsedMs: expect.any(Number), errorCode: "internal" });
    } finally { repair.mockRestore(); log.mockRestore(); }
  });
  it("retains the six-second Census render budget before scheduling facts", async () => {
    const saved = await saveHomeAction(null, form());
    if (!saved?.ok || !saved.homeId) throw new Error("save");
    callbacks.length = 0;
    const stalled = vi.fn<typeof fetch>(() => new Promise(() => {}));
    vi.mocked((await import("../../app/s/[searchId]/homes/census-transport")).censusFetch).mockResolvedValue(stalled);
    vi.useFakeTimers();
    try {
      const rendering = HomeDetailPage({ params: Promise.resolve({ searchId, homeId: saved.homeId }), searchParams: Promise.resolve({}) });
      // Database work is real; advance only after the first HTTP attempt starts.
      await vi.waitFor(() => expect(stalled).toHaveBeenCalledOnce());
      const start = Date.now();
      await vi.advanceTimersByTimeAsync(6000);
      expect(renderToStaticMarkup(await rendering)).toContain("Property facts");
      expect(Date.now() - start).toBeLessThanOrEqual(6000);
      const [row] = await getDb().select().from(homes).where(eq(homes.id, saved.homeId));
      expect(row.jurisdictionLookup).toMatchObject({ status: "unavailable", errorCode: "timeout" });
      expect(callbacks).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
  it.each(["denied", "raced", "interrupted", "pending"] as const)("skips facts when Census returns %s", async status => {
    const saved = await saveHomeAction(null, form());
    if (!saved?.ok || !saved.homeId) throw new Error("save");
    callbacks.length = 0;
    const repair = vi.spyOn(await import("../../lib/jurisdictions/resolve-home"), "resolveHome").mockResolvedValue({ status });
    const ensure = vi.spyOn(await import("../../lib/property-facts/resolve-home"), "ensureHomeFacts");
    try {
      await HomeDetailPage({ params: Promise.resolve({ searchId, homeId: saved.homeId }), searchParams: Promise.resolve({}) });
      expect(callbacks).toHaveLength(0);
      expect(ensure).not.toHaveBeenCalled();
    } finally { repair.mockRestore(); ensure.mockRestore(); }
  });
});
