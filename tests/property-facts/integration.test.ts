import { renderToStaticMarkup } from "react-dom/server";
import { after } from "next/server";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { scheduleHomeResolution } from "../../lib/jurisdictions/resolve-home";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import { importHomesAction } from "../../app/s/[searchId]/homes/actions";
import { e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";

describe("docs/specs/property-facts.md — RLT-54 shared scheduling proof", () => {
  let actor: string, searchId: string, homeId: string, callbacks: (() => Promise<void>)[];
  beforeEach(async () => {
    const { mailer } = await resetApp();
    actor = (await insertUser("property-facts@example.com")).id;
    const search = await createSearch(actor, "Property facts");
    if (!search.ok) throw new Error("search");
    searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/facts", facts: publicAddress });
    if (!home.ok) throw new Error("home");
    homeId = home.homeId;
    await signIn("property-facts@example.com", mailer);
    callbacks = [];
    vi.mocked(after).mockImplementation(callback => { callbacks.push(callback as () => Promise<void>); });
    vi.spyOn(await import("../../app/s/[searchId]/homes/census-transport"), "censusFetch").mockResolvedValue(fixtureFetch());
  });
  async function detail() {
    return renderToStaticMarkup(await HomeDetailPage({ params: Promise.resolve({ searchId, homeId }), searchParams: Promise.resolve({}) }));
  }
  it("National-only panel shows every gap with source and who to ask", async () => {
    const html = await detail();
    expect(html).toContain("Property facts");
    for (const label of ["Flood zone", "Special Flood Hazard Area", "FEMA building-loss rate in this tract", "Wildfire in this county", "Radon zone in this county", "Transportation noise map", "Water supply", "Internet providers in this area", "Cell providers in this area", "Parcel ID", "Recorded parcel/building area", "Year built", "Assessor value/type", "Annual property tax/year", "Official state report card"]) expect(html).toContain(label);
    expect(html).toContain("Ask your county assessor or tax collector");
    expect(html).toContain("Source:");
    expect(html).toContain("Not on file");
  });
  it("one add/edit callback persists Census before loading facts", async () => {
    const hook = vi.fn(async () => {
      const [row] = await getDb().select().from(homes).where(eq(homes.id, homeId));
      expect(row.jurisdictionLookup?.status).toBe("resolved");
      expect(row.geocodeLatitude).not.toBeNull();
    });
    scheduleHomeResolution(callback => callbacks.push(callback), actor, searchId, homeId, { fetchImpl: fixtureFetch() }, hook);
    expect(callbacks).toHaveLength(1);
    expect(hook).not.toHaveBeenCalled();
    await callbacks[0]();
    expect(hook).toHaveBeenCalledOnce();
  });
  it("detail facts add no render lookup", async () => {
    const fetchImpl = vi.fn(fixtureFetch());
    vi.mocked((await import("../../app/s/[searchId]/homes/census-transport")).censusFetch).mockResolvedValue(fetchImpl);
    await detail();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(callbacks).toHaveLength(1);
    await callbacks[0]();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("import resolves Census serially and defers facts", async () => {
    vi.stubEnv("E2E", "1");
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("DATABASE_URL", "postgresql://test:test@127.0.0.1:54346/test");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3326");
    try {
      const data = new FormData();
      data.set("searchId", searchId);
      data.set("links", [e2eListings.read, e2eListings.second, e2eListings.blocked].join("\n"));
      let release!: (response: Response) => void;
      const fetchImpl = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockImplementation(async () => new Response("", { status: 429, headers: { "Retry-After": "900" } }));
      vi.mocked((await import("../../app/s/[searchId]/homes/census-transport")).censusFetch).mockResolvedValue(fetchImpl);
      expect((await importHomesAction(null, data))?.ok).toBe(true);
      expect(callbacks).toHaveLength(1);
      const running = callbacks.shift()!();
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
      release(await fixtureFetch()("https://unused.test"));
      await running;
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(callbacks).toHaveLength(0);
      const rows = await getDb().select().from(homes).orderBy(asc(homes.createdAt));
      const imported = rows.filter(row => row.id !== homeId);
      expect(imported[0].jurisdictionLookup?.status).toBe("resolved");
      expect(imported[1].jurisdictionLookup?.errorCode).toBe("http_429");
      expect(imported[2].jurisdictionLookup).toBeNull();
      homeId = imported[0].id;
      await detail();
      expect(callbacks).toHaveLength(1);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("docs/specs/property-facts.md — route lifetime", () => {
  it("gives every detail/add/edit/import action host 90 seconds", async () => {
    const pages = await Promise.all([
      import("../../app/s/[searchId]/homes/[homeId]/page"),
      import("../../app/s/[searchId]/homes/new/page"),
      import("../../app/s/[searchId]/homes/[homeId]/edit/page"),
      import("../../app/s/[searchId]/page"),
    ]);
    expect(pages.map(page => page.maxDuration)).toEqual([90, 90, 90, 90]);
  });
});
