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

// next/font/google is replaced by the Next compiler; outside it the loaders don't exist.
vi.mock("next/font/google", () => {
  const font = (name: string) => () => ({ className: name, variable: name, style: { fontFamily: name } });
  return { Geist: font("geist"), Bricolage_Grotesque: font("bricolage") };
});

describe("docs/specs/ui-overhaul.md", () => {
  it("says the page was not found and links back to the searches", () => {
    const html = renderToStaticMarkup(createElement(NotFound));
    expect(html).toContain("Page not found");
    expect(html).toContain("The link may be old, or you may not have access to this search.");
    expect(html).toContain('href="/"');
    expect(html).toContain("Go to your searches");
    expect(html).not.toContain("legacy");
  });

  it("links a not-found inside a search back to that search's homes", () => {
    const framed = renderToStaticMarkup(createElement(FramedSearch, { searchId: "abc" }, createElement(SearchNotFound)));
    expect(framed).toContain("Page not found");
    expect(framed).toContain("The link may be old, or you may not have access to this search.");
    expect(framed).toMatch(/<a [^>]*href="\/s\/abc"[^>]*>Back to homes<\/a>/);
    expect(framed).not.toContain("Go to your searches");

    // Without the frame the viewer isn't a member, and /s/<id> would 404 again.
    const bare = renderToStaticMarkup(createElement(SearchNotFound));
    expect(bare).toMatch(/<a [^>]*href="\/"[^>]*>Go to your searches<\/a>/);
    expect(bare).not.toContain("Back to homes");
  });

  it("links a failed page inside a search back to that search's homes", () => {
    const props = { error: new Error("boom"), reset: () => {}, retry: () => {} };
    const framed = renderToStaticMarkup(createElement(FramedSearch, { searchId: "abc" }, createElement(SearchError, props)));
    expect(framed).toContain("This page didn&#x27;t load");
    expect(framed).toContain("Try again. If it keeps happening, go back to your homes.");
    expect(framed).toContain(">Try again</button>");
    expect(framed).toMatch(/<a [^>]*href="\/s\/abc"[^>]*>Back to homes<\/a>/);
    expect(framed).not.toContain("boom");

    const bare = renderToStaticMarkup(createElement(SearchError, props));
    expect(bare).toMatch(/<a [^>]*href="\/"[^>]*>Back to homes<\/a>/);
  });

  it("offers Try again and Back to homes when a page fails", () => {
    expect(typeof ErrorPage).toBe("function");
    expect(typeof GlobalError).toBe("function");
    const props = { error: new Error("boom"), reset: () => {}, retry: () => {} };
    for (const page of [ErrorPage, GlobalError]) {
      const html = renderToStaticMarkup(createElement(page, props));
      expect(html).toContain("This page didn&#x27;t load");
      expect(html).toContain("Try again. If it keeps happening, go back to your homes.");
      expect(html).toContain(">Try again</button>");
      expect(html).toContain('href="/"');
      expect(html).toContain("Back to homes");
      expect(html).not.toContain("boom");
    }
    const global = renderToStaticMarkup(createElement(GlobalError, props));
    expect(global).toMatch(/^<html lang="en"[^>]*class="[^"]*geist[^"]*bricolage/);
    expect(global).toContain("<body");
  });

  it("shows a neutral skeleton while a search page loads, and the home skeleton on a home", () => {
    const html = renderToStaticMarkup(createElement(SearchLoading));
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<p role="status"[^>]*>Loading<\/p>/);
    expect(html.split('data-slot="skeleton"').length - 1).toBe(4);
    // No home card: the image placeholder belongs to the homes list, not every page.
    expect(html).not.toContain("aspect-[16/10]");
    expect(html).not.toContain("Loading homes");

    expect(renderToStaticMarkup(createElement(HomeLoading))).toContain("Loading home");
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
