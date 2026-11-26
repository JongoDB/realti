import { readFile } from "node:fs/promises";
import path from "node:path";
import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import manifest from "../../app/manifest";
import SearchLayout from "../../app/s/[searchId]/layout";
import SearchNotFound from "../../app/s/[searchId]/not-found";
import { SearchChrome } from "../../components/realti/search-chrome";
import { getDb } from "../../lib/db/client";
import { memberships, offerIntents } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { isSubPage, rebuiltSubPages, searchNavItems } from "../../lib/search-nav";
import { createSearch } from "../../lib/searches/create-search";
import { resetApp } from "../helpers/db";
import { buttonNames, elements, links } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const pathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => pathname.current,
}));

const all = { offers: true };

describe("docs/specs/plan.md · docs/specs/ui-overhaul.md", () => {
  it("gives the buyer Homes, Offers, Add home, Plan, and Brief, with Homes current on the list", () => {
    const items = searchNavItems("abc", "/s/abc", all);
    expect(items.map((item) => item.label)).toEqual(["Homes", "Offers", "Add home", "Plan", "Brief"]);
    expect(items.map((item) => item.key)).toEqual(["homes", "offers", "add", "plan", "brief"]);
    expect(items.map((item) => item.href)).toEqual([
      "/s/abc",
      "/s/abc/offers",
      "/s/abc/homes/new",
      "/s/abc/plan",
      "/s/abc/criteria",
    ]);
    expect(items.filter((item) => item.current).map((item) => item.key)).toEqual(["homes"]);
  });

  it("drops the Offers tab when offers are off", () => {
    const items = searchNavItems("abc", "/s/abc", { offers: false });
    expect(items.map((item) => item.label)).toEqual(["Homes", "Add home", "Brief"]);
    expect(items.some((item) => item.key === "offers")).toBe(false);
  });

  it("makes Add home current only on the add page", () => {
    const items = searchNavItems("abc", "/s/abc/homes/new", all);
    expect(items.find((item) => item.key === "add")?.current).toBe(true);
    expect(items.find((item) => item.key === "homes")?.current).toBe(false);
  });

  it("keeps Homes current on a home's own pages", () => {
    const detail = searchNavItems("abc", "/s/abc/homes/123", all);
    expect(detail.filter((item) => item.current).map((item) => item.key)).toEqual(["homes"]);
    const edit = searchNavItems("abc", "/s/abc/homes/123/edit", all);
    expect(edit.filter((item) => item.current).map((item) => item.key)).toEqual(["homes"]);
  });

  it("makes People current on the members page", () => {
    const items = searchNavItems("abc", "/s/abc/members", { ...all, surface: "desktop" });
    expect(items.filter((item) => item.current).map((item) => item.key)).toEqual(["people"]);
  });

  it("makes Offers and Brief current on their own pages", () => {
    expect(searchNavItems("abc", "/s/abc/offers", all).find((item) => item.current)?.key).toBe("offers");
    expect(searchNavItems("abc", "/s/abc/criteria", all).find((item) => item.current)?.key).toBe("brief");
  });

  it("badges Offers only with a positive count", () => {
    const badged = searchNavItems("abc", "/s/abc", { offers: true, offersBadge: 2 });
    expect(badged.find((item) => item.key === "offers")?.badge).toBe(2);

    const zero = searchNavItems("abc", "/s/abc", { offers: true, offersBadge: 0 });
    const offers = zero.find((item) => item.key === "offers");
    expect(offers).toBeDefined();
    expect(offers && "badge" in offers).toBe(false);

    const unset = searchNavItems("abc", "/s/abc", all);
    expect(unset.every((item) => !("badge" in item))).toBe(true);
  });

  it("marks Plan current for the page, intake and Step details without marking Homes", () => {
    for (const path of ["/s/abc/plan", "/s/abc/plan/intake", "/s/abc/plan/steps/123"]) {
      expect(searchNavItems("abc", path, all).filter(item => item.current).map(item => item.key)).toEqual(["plan"]);
    }
  });

  it("hides phone and native chrome on a Plan Step detail while keeping previews as section pages", () => {
    expect(isSubPage("abc", "/s/abc/plan/steps/123")).toBe(true);
    expect(isSubPage("abc", "/s/abc/plan/steps/123/")).toBe(true);
    for (const path of ["/s/abc/plan", "/s/abc/plan/intake", "/s/other/plan/steps/123", "/s/abc/plan/steps", "/s/abc/plan/steps/123/more"]) {
      expect(isSubPage("abc", path)).toBe(false);
    }
  });

  describe("sub-pages", () => {
    const rebuilt = ["detail", "new", "edit"] as const;

    it("matches a home, the add page, and a home's edit page", () => {
      expect(isSubPage("abc", "/s/abc/homes/123", rebuilt)).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/new", rebuilt)).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/123/edit", rebuilt)).toBe(true);
    });

    it("tells the add page apart from a home", () => {
      expect(isSubPage("abc", "/s/abc/homes/new", ["detail"])).toBe(false);
      expect(isSubPage("abc", "/s/abc/homes/new", ["edit"])).toBe(false);
      expect(isSubPage("abc", "/s/abc/homes/123", ["new"])).toBe(false);
      expect(isSubPage("abc", "/s/abc/homes/123", ["edit"])).toBe(false);
      expect(isSubPage("abc", "/s/abc/homes/123/edit", ["detail"])).toBe(false);
      // "new" is the add page, not a home, so it has no edit page.
      expect(isSubPage("abc", "/s/abc/homes/new/edit", rebuilt)).toBe(false);
    });

    it("ignores a trailing slash", () => {
      expect(isSubPage("abc", "/s/abc/homes/123/", rebuilt)).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/new/", rebuilt)).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/123/edit/", rebuilt)).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/", rebuilt)).toBe(false);
    });

    it("matches only the current search", () => {
      expect(isSubPage("abc", "/s/other/homes/123", rebuilt)).toBe(false);
      expect(isSubPage("abc", "/s/abcd/homes/123", rebuilt)).toBe(false);
      expect(isSubPage("abc", "/s/ab/homes/123", rebuilt)).toBe(false);
      expect(isSubPage("abc", "/s/other/homes/new", rebuilt)).toBe(false);
      expect(isSubPage("abc", "/s/other/homes/123/edit", rebuilt)).toBe(false);
    });

    it("leaves the section pages and anything deeper alone", () => {
      for (const path of [
        "",
        "/",
        "/s/abc",
        "/s/abc/",
        "/s/abc/homes",
        "/s/abc/offers",
        "/s/abc/criteria",
        "/s/abc/members",
        "/s/abc/homes/123/photos",
        "/s/abc/homes/123/edit/more",
        "/s/abc/homes//edit",
      ]) {
        expect(isSubPage("abc", path, rebuilt), path).toBe(false);
      }
    });

    it("drops the frame on every rebuilt sub-page: home detail, Add home, and Edit facts", () => {
      // The home page brings its own back control and vote bar (PR 5); Add home and Edit facts
      // bring a close control and their own bottom bar (PR 6).
      expect(rebuiltSubPages).toEqual(["detail", "new", "edit", "step"]);
      expect(isSubPage("abc", "/s/abc/homes/123")).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/new")).toBe(true);
      expect(isSubPage("abc", "/s/abc/homes/123/edit")).toBe(true);
    });
  });

  it("lists 192 and 512 app icons in the manifest, each a PNG of its stated size", async () => {
    const icons = (manifest().icons ?? []).filter((icon) => icon.src.startsWith("/icon-"));
    expect(icons.map(({ src, sizes, type, purpose }) => ({ src, sizes, type, purpose }))).toEqual([
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
    for (const icon of icons) {
      const png = await readFile(path.join(import.meta.dirname, "../../public", icon.src));
      // The IHDR chunk holds width and height at bytes 16 and 20.
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    }
  });

  describe("search layout", () => {
    async function seedSearch() {
      const { mailer } = await resetApp();
      const buyer = await signIn("buyer@example.com", mailer);
      const created = await createSearch(buyer.userId, "Oak Street");
      if (!created.ok) throw new Error(created.code);
      const saved = await saveHome(buyer.userId, created.searchId, { url: "https://example.com/listing/frame" });
      if (!saved.ok) throw new Error(saved.code);
      return { mailer, buyer, searchId: created.searchId, homeId: saved.homeId };
    }

    async function renderLayout(
      searchId: string,
      children: ReactNode = createElement("main", null, "page body"),
      path = `/s/${searchId}`,
    ) {
      pathname.current = path;
      const tree = await SearchLayout({
        children,
        params: Promise.resolve({ searchId }),
      });
      return renderToStaticMarkup(tree);
    }

    // The account menu's items live in a closed Radix portal, which renders nothing on the
    // server, so read what the layout hands the frame instead.
    async function allSearchesFlags(searchId: string) {
      const tree = await SearchLayout({
        children: createElement("main", null, "page body"),
        params: Promise.resolve({ searchId }),
      });
      const flags: unknown[] = [];
      const walk = (node: ReactNode) => {
        Children.forEach(node, (child) => {
          if (!isValidElement(child)) return;
          const props = child.props as { allSearches?: unknown; children?: ReactNode };
          if (child.type === SearchChrome) flags.push(props.allSearches);
          walk(props.children);
        });
      };
      walk(tree);
      return flags;
    }

    function count(html: string, needle: string) {
      return html.split(needle).length - 1;
    }

    // The two "Search sections" navs: the phone tab bar (every tab, Add home included) and the
    // desktop nav (the sections; its Add home button sits beside it). Each item's spoken name.
    function sectionNavs(html: string) {
      const navs = elements(html, "nav").filter((nav) => nav.attrs["aria-label"] === "Search sections");
      const phone = navs.filter((nav) => nav.attrs["data-slot"] === "tab-bar");
      const desktop = navs.filter((nav) => nav.attrs["data-slot"] !== "tab-bar");
      expect(phone).toHaveLength(1);
      expect(desktop).toHaveLength(1);
      const read = (nav: (typeof navs)[number]) => ({
        items: elements(nav.html, "li").length,
        names: links(nav.html).map((link) => link.name),
      });
      return { phone: read(phone[0]), desktop: read(desktop[0]) };
    }

    it("frames the buyer's search with both navs, the search name, and the account menu", async () => {
      const { searchId } = await seedSearch();
      const html = await renderLayout(searchId);
      expect(html).toContain("page body");
      expect(count(html, 'aria-label="Search sections"')).toBe(2);
      expect(html).toContain('aria-label="Realti, home"');
      // The buyer owns this search and is in no other, so "/" would send her straight back:
      // the switcher still offers New search.
      expect(elements(html, "header").some((header) => header.text.includes("Oak Street"))).toBe(true);
      expect(links(html).filter((link) => link.name.includes("Oak Street"))).toEqual([]);
      expect(html).toContain('aria-label="Your account, buyer"');
      // No badge for the buyer: the Offers tab's name is just "Offers".
      expect(sectionNavs(html)).toEqual({
        phone: { items: 5, names: ["Homes", "Offers", "Add home", "Plan", "Brief"] },
        desktop: { items: 5, names: ["Homes", "Offers", "Plan", "Brief", "People"] },
      });
      expect(links(html)).toContainEqual({ name: "Add home", href: `/s/${searchId}/homes/new` });
    });

    it.each(["buyer", "partner", "realtor", "family"] as const)("keeps %s phone navigation within five tabs and People in the header", async (role) => {
      const { mailer, searchId } = await seedSearch();
      for (const [index, memberRole] of ["partner", "family", "realtor"].entries()) {
        const person = await signIn(`member${index}@example.com`, mailer);
        await getDb().insert(memberships).values({ searchId, userId: person.userId, role: memberRole });
      }
      if (role === "buyer") await signIn("buyer@example.com", mailer);
      else await signIn(`member${["partner", "family", "realtor"].indexOf(role)}@example.com`, mailer);
      const html = await renderLayout(searchId);
      const navs = sectionNavs(html);
      expect(navs.phone.names).toEqual(role === "family" ? ["Homes", "Add home", "Brief"] : ["Homes", "Offers", "Add home", "Plan", "Brief"]);
      expect(navs.desktop.names).toEqual(role === "family" ? ["Homes", "Brief", "People"] : ["Homes", "Offers", "Plan", "Brief", "People"]);
      const phoneHeader = elements(html, "header").find(header => header.attrs["data-slot"] === "app-header");
      expect(phoneHeader).toBeDefined();
      const people = elements(phoneHeader!.html, "a").find(link => link.attrs["aria-label"] === "People");
      expect(people?.attrs.href).toBe(`/s/${searchId}/members`);
      expect([...people!.html.matchAll(/data-slot="avatar"/g)]).toHaveLength(3);
    });

    it("offers the search-name menu to a member with one search", async () => {
      const { mailer, searchId } = await seedSearch();
      const partner = await signIn("partner@example.com", mailer);
      await getDb().insert(memberships).values({ searchId, userId: partner.userId, role: "partner" });
      const html = await renderLayout(searchId);
      expect(buttonNames(html)).toContain("Switch search, current: Oak Street");
    });

    it("marks the phone People link current only on the members section", async () => {
      const { searchId } = await seedSearch();
      for (const [path, current] of [[`/s/${searchId}/members`, true], [`/s/${searchId}/criteria`, false]] as const) {
        const html = await renderLayout(searchId, undefined, path);
        const header = elements(html, "header").find(row => row.attrs["data-slot"] === "app-header");
        const people = elements(header!.html, "a").find(link => link.attrs["aria-label"] === "People");
        expect(people?.attrs["aria-current"]).toBe(current ? "page" : undefined);
      }
    });

    it("gives family three tabs and no Offers or Plan", async () => {
      const { mailer, searchId } = await seedSearch();
      const family = await signIn("family@example.com", mailer);
      await getDb().insert(memberships).values({ searchId, userId: family.userId, role: "family" });
      const html = await renderLayout(searchId);
      expect(sectionNavs(html)).toEqual({
        phone: { items: 3, names: ["Homes", "Add home", "Brief"] },
        desktop: { items: 3, names: ["Homes", "Brief", "People"] },
      });
      expect(links(html).filter((link) => link.href === `/s/${searchId}/offers`)).toEqual([]);
    });

    it("badges Offers for the realtor with requests waiting, and for no one else", async () => {
      const { mailer, buyer, searchId, homeId } = await seedSearch();
      await getDb().insert(offerIntents).values({
        homeId,
        searchId,
        createdByUserId: buyer.userId,
        offerPriceCents: 45_000_000,
        status: "sent",
        sentAt: new Date(),
      });
      const forBuyer = sectionNavs(await renderLayout(searchId));
      expect(forBuyer.phone.names).toEqual(["Homes", "Offers", "Add home", "Plan", "Brief"]);
      expect(forBuyer.desktop.names).toEqual(["Homes", "Offers", "Plan", "Brief", "People"]);

      const realtor = await signIn("realtor@example.com", mailer);
      await getDb().insert(memberships).values({ searchId, userId: realtor.userId, role: "realtor" });
      const html = await renderLayout(searchId);
      const forRealtor = sectionNavs(html);
      expect(forRealtor.phone.names).toEqual(["Homes", "Offers, 1 waiting", "Add home", "Plan", "Brief"]);
      expect(forRealtor.desktop.names).toEqual(["Homes", "Offers, 1 waiting", "Plan", "Brief", "People"]);
      // The count also shows: a "1" that screen readers skip, since the name already says it.
      for (const nav of elements(html, "nav")) {
        const offers = elements(nav.html, "a").find((link) => link.attrs.href === `/s/${searchId}/offers`);
        expect(offers?.text.split(" ")).toContain("1");
      }
    });

    it("offers All searches unless / would send the user straight back", async () => {
      const { mailer, buyer, searchId } = await seedSearch();
      // The buyer owns this search and is in no other, so / redirects here.
      expect(await allSearchesFlags(searchId)).toEqual([false]);

      // The partner's only membership is someone else's search; / lists it and offers to create one.
      const partner = await signIn("partner@example.com", mailer);
      await getDb().insert(memberships).values({ searchId, userId: partner.userId, role: "partner" });
      expect(await allSearchesFlags(searchId)).toEqual([true]);

      // Once the buyer joins a second search, / lists both.
      const other = await signIn("other-buyer@example.com", mailer);
      const second = await createSearch(other.userId, "Pine Lane");
      if (!second.ok) throw new Error(second.code);
      await getDb().insert(memberships).values({ searchId: second.searchId, userId: buyer.userId, role: "partner" });
      await signIn("buyer@example.com", mailer);
      expect(await allSearchesFlags(searchId)).toEqual([true]);
    });

    it("drops the phone header and tab bar on the rebuilt home page, keeping the desktop nav", async () => {
      const { searchId, homeId } = await seedSearch();
      const html = await renderLayout(searchId, undefined, `/s/${searchId}/homes/${homeId}`);
      expect(count(html, 'aria-label="Search sections"')).toBe(1);
      expect(count(html, 'aria-label="Your account, buyer"')).toBe(1);
      expect(html).not.toContain('data-slot="tab-bar"');
    });

    it("drops phone and native chrome on Step detail while desktop Plan stays current", async () => {
      const { searchId } = await seedSearch();
      const html = await renderLayout(searchId, undefined, `/s/${searchId}/plan/steps/123`);
      expect(html).toContain('data-native-nav="null"');
      expect(html).not.toContain('data-slot="tab-bar"');
      const plan = elements(html, "a").find(link => link.attrs.href === `/s/${searchId}/plan`);
      expect(plan?.attrs["aria-current"]).toBe("page");
    });

    it("drops the phone header and tab bar on Add home and Edit facts, which bring their own", async () => {
      const { searchId, homeId } = await seedSearch();
      for (const path of [`/s/${searchId}/homes/new`, `/s/${searchId}/homes/${homeId}/edit`]) {
        const html = await renderLayout(searchId, undefined, path);
        expect(count(html, 'aria-label="Search sections"'), path).toBe(1);
        expect(count(html, 'aria-label="Your account, buyer"'), path).toBe(1);
        expect(count(html, 'data-slot="tab-bar-spacer"'), path).toBe(0);
      }
    });

    it("keeps the frame around a not-found page and links back to the search's homes", async () => {
      const { mailer, searchId } = await seedSearch();
      const framed = await renderLayout(searchId, createElement(SearchNotFound));
      expect(count(framed, 'aria-label="Search sections"')).toBe(2);
      expect(framed).toContain("Page not found");
      expect(framed).toMatch(new RegExp(`<a [^>]*href="/s/${searchId}"[^>]*>Back to homes</a>`));

      // A non-member gets no frame, and /s/<id> would only 404 again.
      await signIn("stranger@example.com", mailer);
      const bare = await renderLayout(searchId, createElement(SearchNotFound));
      expect(bare).not.toContain("Search sections");
      expect(bare).toMatch(/<a [^>]*href="\/"[^>]*>Go to your searches<\/a>/);
    });

    it("renders the page bare without a membership or a session", async () => {
      const { mailer, searchId } = await seedSearch();
      await signIn("stranger@example.com", mailer);
      const stranger = await renderLayout(searchId);
      expect(stranger).toContain("page body");
      expect(stranger).not.toContain("Search sections");
      expect(stranger).not.toContain("Your account");

      setTestRequestHeaders(new Headers());
      const signedOut = await renderLayout(searchId);
      expect(signedOut).toContain("page body");
      expect(signedOut).not.toContain("Search sections");
    });
  });
});
