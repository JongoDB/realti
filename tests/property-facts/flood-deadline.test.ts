import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { propertyFactSources } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import type { PropertyFactSource } from "../../lib/property-facts/model";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { nationalSources } from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import zones from "../../app/s/[searchId]/homes/e2e-property-facts-fixtures/city-hall-zones.json";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
describe("docs/specs/property-facts.md — flood source and remaining-chain deadlines", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    await resetApp(); actor = (await insertUser("flood-deadline@example.com")).id;
    const search = await createSearch(actor, "Flood deadlines"); if (!search.ok) throw new Error(search.code); searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/flood-deadline", facts: publicAddress }); if (!home.ok) throw new Error(home.code); homeId = home.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch(), now: () => NOW });
  });
  afterEach(() => vi.useRealTimers());
  it.each([false, true])("keeps a valid zone when a panel hangs, late-chain=%s", async late => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let time = NOW, deadline: number | undefined;
    const flood = nationalSources.find(s => s.id === "fema.flood")!;
    const source: PropertyFactSource = { ...flood, load: (context, deps) => { deadline = deps.deadline; return flood.load(context, deps); } };
    // Both workers finish prior work before flood starts; the logical chain then
    // has 1.5 s left. The two preludes make that ordering independent of DB scheduling.
    const preludes: PropertyFactSource[] = late ? ["fema.nri", "usfs.wildfire"].map(id => ({
      ...nationalSources.find(s => s.id === id)!, enabled: true,
      load: async () => { time = NOW + 22500; return { status: "missing", reason: "no_dataset", facts: {} }; },
    })) : [];
    let started!: (signal: AbortSignal) => void;
    const panelStarted = new Promise<AbortSignal>(resolve => { started = resolve; });
    let cancellations = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname.endsWith("/28/query")) return Response.json(zones.response);
      if (!new URL(String(input)).pathname.endsWith("/3/query")) throw new Error("unknown fixture URL");
      const signal = init!.signal!;
      started(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => { cancellations++; reject(new DOMException("Aborted", "AbortError")); }, { once: true });
      });
    };
    const running = ensureHomeFacts(actor, searchId, homeId, { sources: [...preludes, source], fetchImpl, now: () => time });
    const signal = await panelStarted;
    await vi.advanceTimersByTimeAsync(late ? 1400 : 3000);
    await running;
    const [stored] = await getDb().select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, flood.id)));
    expect(stored).toMatchObject({ status: "partial", reason: "timeout", expiresAt: null, retryAfter: new Date(time + 86400000), attemptId: null, leaseUntil: null });
    expect(stored.facts["flood.zone"]).toMatchObject({ value: [{ zone: "X", panels: [] }], provenance: { period: null } });
    expect(deadline).toBe(time + (late ? 1400 : 3000));
    expect(signal.aborted).toBe(true);
    expect(cancellations).toBe(1);
  });
});
