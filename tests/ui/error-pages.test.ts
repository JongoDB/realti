import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ErrorPage from "../../app/error";
import GlobalError from "../../app/global-error";
import NotFound from "../../app/not-found";
import { EmptyState } from "../../components/realti/empty-state";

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

  it("renders an empty state with a title, a body, and an action", () => {
    const html = renderToStaticMarkup(
      createElement(EmptyState, { title: "No homes yet", action: createElement("a", { href: "/x" }, "Add home") }, "Body"),
    );
    expect(html).toContain("No homes yet");
    expect(html).toContain("Body");
    expect(html).toContain('href="/x"');
  });
});
