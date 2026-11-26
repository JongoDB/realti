import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "../../app/api/v1/searches/[searchId]/homes/route";
import SearchLayout from "../../app/s/[searchId]/layout";
import { apiResponseSchema } from "../../lib/api/v1/common";
import { navItemsResponseSchema } from "../../lib/native/bridge";
import { homesListDataSchema, homesListResponseSchema } from "../../lib/api/v1/homes";
import { offerIntents } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { decode } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { apiFixture, apiRoles, refusal } from "./fixtures";

const pathname = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", async importOriginal => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  usePathname: () => pathname.current,
}));

async function layoutNav(searchId: string, path = `/s/${searchId}`) {
  pathname.current = path;
  const tree = await SearchLayout({ children: createElement("main", null, "homes"), params: Promise.resolve({ searchId }) });
  const html = renderToStaticMarkup(tree);
  const attribute = /data-native-nav="([^"]+)"/.exec(html);
  expect(attribute, "The real layout must emit its bridge navigation").not.toBeNull();
  return JSON.parse(decode(attribute![1]));
}

async function responseFixture() {
  const f = await apiFixture();
  const response = await GET(f.request("buyer", ""), { params: Promise.resolve({ searchId: f.searchId }) });
  return { f, raw: await response.json() };
}

describe("docs/specs/native-apps.md · authoritative native homes navigation", () => {
  it("returns the layout's exact phone navigation for each role, with a search-wide realtor badge", async () => {
    const f = await apiFixture();
    await f.db.insert(offerIntents).values({ searchId: f.searchId, homeId: f.homeId, createdByUserId: f.actors.buyer.userId, offerPriceCents: 100, status: "sent" });
    const draft = await saveHome(f.actors.buyer.userId, f.searchId, { url: "https://example.com/draft" });
    if (!draft.ok) throw new Error(draft.code);
    await f.db.insert(offerIntents).values({ searchId: f.searchId, homeId: draft.homeId, createdByUserId: f.actors.buyer.userId, offerPriceCents: 100, status: "draft" });
    const other = await createSearch(f.actors.buyer.userId, "Other search");
    if (!other.ok) throw new Error(other.code);
    const foreign = await saveHome(f.actors.buyer.userId, other.searchId, { url: "https://example.com/foreign" });
    if (!foreign.ok) throw new Error(foreign.code);
    await f.db.insert(offerIntents).values({ searchId: other.searchId, homeId: foreign.homeId, createdByUserId: f.actors.buyer.userId, offerPriceCents: 100, status: "sent" });

    for (const role of apiRoles) {
      const request = f.request(role, "?q=no-home-matches-this");
      const response = await GET(request, { params: Promise.resolve({ searchId: f.searchId }) });
      const raw = await response.json();
      const denied = refusal(role);
      expect(response.status, role).toBe(denied?.status ?? 200);
      if (denied) {
        expect(raw).toEqual({ ok: false, code: denied.code });
        continue;
      }
      expect(raw.data.nav, "Homes GET must publish authoritative navigation").toBeDefined();
      const parsed = homesListResponseSchema.parse(raw);
      if (!parsed.ok) throw new Error(parsed.code);
      expect(parsed.data.homes).toEqual([]);
      expect(parsed.data.nav).toEqual(raw.data.nav);
      const headers = new Headers(request.headers);
      headers.set("user-agent", "RealtiApp/0.2.0 (4; iPhone; iOS 27)");
      setTestRequestHeaders(headers);
      expect(raw.data.nav).toEqual(await layoutNav(f.searchId));
      expect(raw.data.nav.map((item: { key: string }) => item.key)).toEqual(role === "family" ? ["homes", "add", "brief"] : ["homes", "offers", "add", "plan", "brief"]);
      expect(raw.data.nav.filter((item: { current: boolean }) => item.current).map((item: { key: string }) => item.key)).toEqual(["homes"]);
      const offers = raw.data.nav.find((item: { key: string }) => item.key === "offers");
      expect(offers?.badge).toBe(role === "realtor" ? 1 : undefined);
    }
    const headers = new Headers(f.request("realtor", "").headers);
    headers.set("user-agent", "RealtiApp/0.2.0 (4; iPhone; iOS 27)");
    setTestRequestHeaders(headers);
    const plan = await layoutNav(f.searchId, `/s/${f.searchId}/plan`);
    expect(plan.filter((item: { current: boolean }) => item.current).map((item: { key: string }) => item.key)).toEqual(["plan"]);
    expect(plan.find((item: { key: string }) => item.key === "offers").badge).toBe(1);
  });

  it("keeps nav optional for older servers, filters unknown keys and caps the received array first", async () => {
    const { raw } = await responseFixture();
    const { nav, ...olderData } = raw.data;
    const older = homesListResponseSchema.parse({ ok: true, data: olderData });
    expect(older.ok && older.data.nav).toBeUndefined();
    expect(nav).toHaveLength(5);
    const future = { key: "future-key", href: "https://untrusted.example", future: true };
    expect(navItemsResponseSchema.parse([...nav.slice(0, 4), future])).toEqual(nav.slice(0, 4));
    const six = [...nav, future];
    expect(navItemsResponseSchema.safeParse(six).success).toBe(false);
    const parsed = homesListResponseSchema.parse({ ok: true, data: { ...raw.data, nav: six } });
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.nav).toBeUndefined();
    expect(parsed.data.homes).toEqual(raw.data.homes);
  });

  it("allows an older client without the nav field to parse the additive response", async () => {
    const { raw } = await responseFixture();
    const oldClient = apiResponseSchema(homesListDataSchema.omit({ nav: true, allSearches: true }));
    const { nav, allSearches, ...olderData } = raw.data;
    expect(nav).toHaveLength(5);
    expect(typeof allSearches).toBe("boolean");
    expect(oldClient.parse(raw)).toEqual({ ok: true, data: olderData });
  });

  it("strips future nav item fields without changing known bridge fields", async () => {
    const { raw } = await responseFixture();
    expect(raw.data.nav).toBeDefined();
    const parsed = homesListResponseSchema.parse({ ok: true, data: { ...raw.data, nav: raw.data.nav.map((item: object) => ({ ...item, future: true })) } });
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.nav).toEqual(raw.data.nav);
  });

  it("drops hostile or malformed navigation while preserving a usable list", async () => {
    const { f, raw } = await responseFixture();
    const base = `/s/${f.searchId}`;
    const item = { key: "homes", label: "Homes", href: base, current: true };
    for (const href of ["https://untrusted.example" + base, "//untrusted.example" + base, "/account", "/s/not-a-uuid", base + "/../account", base + "/%2e%2e/account", base + "\\account", base + "?redirect=external"]) {
      expect(navItemsResponseSchema.safeParse([{ ...item, href }]).success, href).toBe(false);
      const parsed = homesListResponseSchema.parse({ ok: true, data: { ...raw.data, nav: [{ ...item, href }] } });
      expect(parsed.ok && parsed.data.nav, href).toBeUndefined();
      expect(parsed.ok && parsed.data.homes, href).toEqual(raw.data.homes);
    }
    const sixKnown = ["homes", "offers", "add", "plan", "brief", "people"].map(key => ({ ...item, key }));
    for (const nav of [null, [{}], [{ ...item, current: "yes" }], [{ ...item, badge: 0 }], [{ ...item, label: "x".repeat(41) }], [item, item], sixKnown]) {
      expect(navItemsResponseSchema.safeParse(nav).success).toBe(false);
      const parsed = homesListResponseSchema.parse({ ok: true, data: { ...raw.data, nav } });
      expect(parsed.ok && parsed.data.nav).toBeUndefined();
      expect(parsed.ok && parsed.data.homes).toEqual(raw.data.homes);
    }
  });
});
