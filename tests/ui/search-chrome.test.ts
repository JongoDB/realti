import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import SearchError from "../../app/s/[searchId]/error";
import SearchNotFound from "../../app/s/[searchId]/not-found";
import { SearchChrome } from "../../components/realti/search-chrome";

const pathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => pathname.current,
}));

// No sub-page is rebuilt yet, so the shipped list is empty. Pretend all three are, to see the
// chrome step aside the way it will once PRs 5 and 6 add their kinds.
vi.mock("../../lib/search-nav", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/search-nav")>();
  return {
    ...actual,
    isSubPage: (searchId: string, path: string) => actual.isSubPage(searchId, path, ["detail", "new", "edit"]),
  };
});

const props = {
  searchId: "abc",
  searchName: "Oak Street",
  offers: true,
  user: { id: "user-1", name: "Bea", email: "buyer@example.com" },
  allSearches: true,
  switcher: { rows: [{ searchId: "abc", name: "Oak Street", role: "partner", owned: false }], ownedCount: 0 },
};

function render(path: string, page: ReturnType<typeof createElement> = createElement("main", null, "page body")) {
  pathname.current = path;
  return renderToStaticMarkup(createElement(SearchChrome, props, page));
}

function count(html: string, needle: string) {
  return html.split(needle).length - 1;
}

describe("docs/specs/ui-overhaul.md", () => {
  it("shows the phone header, tab bar, and its spacer on a section page", () => {
    const html = render("/s/abc");
    expect(html).toContain("page body");
    expect(count(html, 'aria-label="Search sections"')).toBe(2);
    expect(count(html, 'aria-label="Your account, Bea"')).toBe(2);
    expect(count(html, 'data-slot="tab-bar-spacer"')).toBe(1);
  });

  it("drops the phone header, tab bar, and spacer on a rebuilt sub-page and keeps the desktop nav", () => {
    for (const path of ["/s/abc/homes/123", "/s/abc/homes/new", "/s/abc/homes/123/edit"]) {
      const html = render(path);
      expect(html, path).toContain("page body");
      // Only the desktop nav is left: one sections nav and one account button.
      expect(count(html, 'aria-label="Search sections"'), path).toBe(1);
      expect(count(html, 'aria-label="Your account, Bea"'), path).toBe(1);
      expect(html, path).toContain('aria-label="Switch search, current: Oak Street"');
      expect(count(html, 'data-slot="tab-bar-spacer"'), path).toBe(0);
    }
  });

  it("keeps the phone frame on section pages and on another search's home", () => {
    for (const path of ["/s/abc/homes", "/s/abc/offers", "/s/abc/criteria", "/s/abc/members", "/s/other/homes/123"]) {
      expect(count(render(path), 'aria-label="Search sections"'), path).toBe(2);
    }
  });

  it("keeps the phone frame for not found and errors, even where a home would have hidden it", () => {
    const retry = { error: new Error("boom"), reset: () => {}, retry: () => {} };
    for (const [label, page] of [
      ["not found", createElement(SearchNotFound)],
      ["error", createElement(SearchError, retry)],
    ] as const) {
      for (const path of ["/s/abc/homes/123", "/s/abc/homes/123/edit", "/s/abc/offers"]) {
        const html = render(path, page);
        const where = `${label} at ${path}`;
        // The desktop nav plus the phone tab bar, the desktop and phone account buttons, once each.
        expect(count(html, 'aria-label="Search sections"'), where).toBe(2);
        expect(count(html, 'aria-label="Your account, Bea"'), where).toBe(2);
        expect(count(html, 'data-slot="tab-bar-spacer"'), where).toBe(1);
        expect(html, where).toContain('href="/s/abc"');
      }
    }
  });
});
