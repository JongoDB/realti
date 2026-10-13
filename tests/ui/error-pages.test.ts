import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ErrorPage from "../../app/error";
import GlobalError from "../../app/global-error";
import NotFound from "../../app/not-found";
import SearchError from "../../app/s/[searchId]/error";
import HomeLoading from "../../app/s/[searchId]/homes/[homeId]/loading";
import SearchLoading from "../../app/s/[searchId]/loading";
import SearchNotFound from "../../app/s/[searchId]/not-found";
import { EmptyState } from "../../components/realti/empty-state";
import { FramedSearch } from "../../components/realti/search-frame";
import { buttonNames, elements, links, textContent } from "../helpers/html";

// next/font/google is replaced by the Next compiler; outside it the loaders don't exist.
vi.mock("next/font/google", () => {
  const font = (name: string) => () => ({ className: name, variable: name, style: { fontFamily: name } });
  return { Geist: font("geist"), Bricolage_Grotesque: font("bricolage") };
});

describe("docs/specs/ui-overhaul.md", () => {
  const failedTitle = "This page didn't load";
  const failedBody = "Try again. If it keeps happening, go back to your homes.";
  const missingBody = "The link may be old, or you may not have access to this search.";

  it("says the page was not found and links back to the searches", () => {
    const html = renderToStaticMarkup(createElement(NotFound));
    const text = textContent(html);
    expect(elements(html, "h1").map((heading) => heading.text)).toEqual(["Page not found"]);
    expect(text).toContain(missingBody);
    expect(links(html)).toEqual([{ name: "Go to your searches", href: "/" }]);
    expect(html).not.toContain("legacy");
    // A whole-page empty state stands unboxed; only in-page ones are cards.
    expect(html).toMatch(/data-slot="empty-state" data-variant="page"/);
  });

  it("links a not-found inside a search back to that search's homes", () => {
    const framed = renderToStaticMarkup(createElement(FramedSearch, { searchId: "abc" }, createElement(SearchNotFound)));
    expect(elements(framed, "h1").map((heading) => heading.text)).toEqual(["Page not found"]);
    expect(textContent(framed)).toContain(missingBody);
    expect(links(framed)).toEqual([{ name: "Back to homes", href: "/s/abc" }]);

    // Without the frame the viewer isn't a member, and /s/<id> would 404 again.
    const bare = renderToStaticMarkup(createElement(SearchNotFound));
    expect(links(bare)).toEqual([{ name: "Go to your searches", href: "/" }]);
  });

  it("links a failed page inside a search back to that search's homes", () => {
    const props = { error: new Error("boom"), reset: () => {}, retry: () => {} };
    const framed = renderToStaticMarkup(createElement(FramedSearch, { searchId: "abc" }, createElement(SearchError, props)));
    expect(elements(framed, "h1").map((heading) => heading.text)).toEqual([failedTitle]);
    expect(textContent(framed)).toContain(failedBody);
    expect(buttonNames(framed)).toEqual(["Try again"]);
    expect(links(framed)).toEqual([{ name: "Back to homes", href: "/s/abc" }]);
    expect(textContent(framed)).not.toContain("boom");

    const bare = renderToStaticMarkup(createElement(SearchError, props));
    expect(links(bare)).toEqual([{ name: "Back to homes", href: "/" }]);
  });

  it("offers Try again and Back to homes when a page fails", () => {
    expect(typeof ErrorPage).toBe("function");
    expect(typeof GlobalError).toBe("function");
    const props = { error: new Error("boom"), reset: () => {}, retry: () => {} };
    for (const page of [ErrorPage, GlobalError]) {
      const html = renderToStaticMarkup(createElement(page, props));
      expect(elements(html, "h1").map((heading) => heading.text)).toEqual([failedTitle]);
      expect(textContent(html)).toContain(failedBody);
      expect(buttonNames(html)).toEqual(["Try again"]);
      expect(links(html)).toEqual([{ name: "Back to homes", href: "/" }]);
      expect(textContent(html)).not.toContain("boom");
    }

    // It replaces the root layout, so it brings its own document, language, and fonts.
    const global = renderToStaticMarkup(createElement(GlobalError, props));
    const [document] = elements(global, "html");
    expect(document.attrs.lang).toBe("en");
    expect(document.attrs.class.split(/\s+/)).toEqual(expect.arrayContaining(["geist", "bricolage"]));
    expect(elements(global, "body")).toHaveLength(1);
    expect(elements(global, "title").map((title) => title.text)).toEqual([`${failedTitle} · Realti`]);
  });

  it("shows a neutral skeleton while a search page loads, and the home skeleton on a home", () => {
    const html = renderToStaticMarkup(createElement(SearchLoading));
    expect(elements(html, "main")[0].attrs["aria-busy"]).toBe("true");
    expect(elements(html, "p").filter((p) => p.attrs.role === "status").map((p) => p.text)).toEqual(["Loading"]);
    expect(html.split('data-slot="skeleton"').length - 1).toBe(4);
    // No home card: the image placeholder belongs to the homes list, not every page.
    expect(html).not.toContain("aspect-[16/10]");
    expect(html).not.toContain("Loading homes");

    const home = renderToStaticMarkup(createElement(HomeLoading));
    expect(elements(home, "p").filter((p) => p.attrs.role === "status").map((p) => p.text)).toEqual(["Loading home"]);
  });

  it("renders an empty state with a title, a body, and an action", () => {
    const html = renderToStaticMarkup(
      createElement(EmptyState, { title: "No homes yet", action: createElement("a", { href: "/x" }, "Add home") }, "Body"),
    );
    expect(html).toContain("No homes yet");
    expect(html).toContain("Body");
    expect(html).toContain('href="/x"');
  });
});
