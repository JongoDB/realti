import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { avatarTone } from "../../components/ui/avatar";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";

const palette = [
  { bg: "#ECE1D0", fg: "#5C4630" },
  { bg: "#D8E6EC", fg: "#2F4F5C" },
  { bg: "#E9DEEA", fg: "#5A3D5C" },
  { bg: "#DDEBD9", fg: "#35553A" },
  { bg: "#F3DED6", fg: "#6B3B2C" },
  { bg: "#E2E2F1", fg: "#3E3F6B" },
];

describe("docs/specs/ui-overhaul.md", () => {
  it("merges class names so the later Tailwind utility wins", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
    expect(cn("a", false && "b", "c")).toBe("a c");
  });

  it("merges the custom radius, shadow, easing, and font tokens with their built-in rivals", () => {
    expect(cn("ease-out-soft", "ease-in")).toBe("ease-in");
    expect(cn("rounded-control", "rounded-full")).toBe("rounded-full");
    expect(cn("shadow-float", "shadow-none")).toBe("shadow-none");
    expect(cn("rounded-t-card", "rounded-t-none")).toBe("rounded-t-none");
    expect(cn("font-display", "font-sans")).toBe("font-sans");
  });

  it("colors an avatar from a stable palette keyed by member id", () => {
    expect(avatarTone("same-id")).toEqual(avatarTone("same-id"));
    expect(palette).toContainEqual(avatarTone("same-id"));
    expect(avatarTone("member-a")).toEqual(palette[0]);
    expect(avatarTone("member-b")).toEqual(palette[1]);
    expect(avatarTone("member-a")).not.toEqual(avatarTone("member-b"));
  });

  it("shows a pending button as busy and disabled with the same label", () => {
    const html = renderToStaticMarkup(createElement(Button, { pending: true }, "Save"));
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<button[^>]*\sdisabled=""/);
    expect(html).toContain("animate-spin");
    expect(html).toContain("Save");
  });

  it("renders a button as its child element with asChild", () => {
    const html = renderToStaticMarkup(
      createElement(Button, { asChild: true }, createElement("a", { href: "/x" }, "Go")),
    );
    expect(html.startsWith("<a")).toBe(true);
    expect(html).toContain('href="/x"');
  });

  it("renders a badge with a dot and its label", () => {
    const html = renderToStaticMarkup(createElement(Badge, { variant: "yes", dot: true }, "Yes"));
    expect(html).toContain("Yes");
  });
});
