import { createElement, type ComponentProps, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Avatar, avatarTone } from "../../components/ui/avatar";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { segmentedSelect, segmentedValue } from "../../components/ui/segmented";
import { Toaster } from "../../components/ui/toaster";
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

  it("shows a pending button as busy with the same label, and keeps it focusable", () => {
    const html = renderToStaticMarkup(createElement(Button, { pending: true }, "Save"));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-disabled="true"');
    // Native disabled would drop focus to the page while the action runs.
    expect(html).not.toMatch(/<button[^>]*\sdisabled=""/);
    expect(html).toContain("animate-spin");
    expect(html).toContain("Save");
  });

  it("ignores clicks on a pending button and stops it submitting its form", () => {
    const onClick = vi.fn();
    const click = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn() });

    const pending = Button({ pending: true, type: "submit", onClick }).props as ComponentProps<"button">;
    const blocked = click();
    pending.onClick?.(blocked as unknown as MouseEvent<HTMLButtonElement>);
    // preventDefault on a submit button's click cancels the submit, Enter in a field included.
    expect(blocked.preventDefault).toHaveBeenCalled();
    expect(blocked.stopPropagation).toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();

    const idle = Button({ type: "submit", onClick }).props as ComponentProps<"button">;
    const passed = click();
    idle.onClick?.(passed as unknown as MouseEvent<HTMLButtonElement>);
    expect(onClick).toHaveBeenCalledWith(passed);
    expect(passed.preventDefault).not.toHaveBeenCalled();
  });

  it("still disables a button natively when asked to", () => {
    const html = renderToStaticMarkup(createElement(Button, { disabled: true }, "Save"));
    expect(html).toMatch(/<button[^>]*\sdisabled=""/);
    expect(html).not.toContain("aria-busy=");
  });

  it("treats a segmented control as controlled whenever value is passed, even as nothing", () => {
    // Controlled with nothing selected: a click reports the pick but keeps nothing selected,
    // because the internal value is ignored until the parent passes a new value.
    const none = { value: undefined };
    expect(segmentedValue(none, "")).toBe("");
    const click = segmentedSelect("any", none);
    expect(click).toEqual({ notify: "any", keep: false });
    expect(segmentedValue(none, "any")).toBe("");
    expect(segmentedValue({ value: "any" }, "")).toBe("any");

    // Uncontrolled: the control keeps its own pick.
    const free = {};
    expect(segmentedValue(free, "")).toBe("");
    expect(segmentedSelect("2", free)).toEqual({ notify: "2", keep: true });
    expect(segmentedValue(free, "2")).toBe("2");

    // Radix sends "" when the selected item is clicked again; a segmented control never deselects.
    expect(segmentedSelect("", none)).toBeNull();
    expect(segmentedSelect("", free)).toBeNull();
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

  it("shows a question mark on an avatar whose name is empty or blank", () => {
    for (const name of ["", "   "]) {
      expect(renderToStaticMarkup(createElement(Avatar, { name, id: "member-a" }))).toMatch(/>\?<\/span>$/);
    }
    expect(renderToStaticMarkup(createElement(Avatar, { name: " bea", id: "member-a" }))).toMatch(/>B<\/span>$/);
  });

  it("rings a focused inverse button in white, since it sits on brand-colored cards", () => {
    const html = renderToStaticMarkup(createElement(Button, { variant: "inverse" }, "Open"));
    expect(html).toContain("focus-visible:outline-white");
    expect(html).not.toContain("focus-visible:outline-brand");
    expect(renderToStaticMarkup(createElement(Button, null, "Save"))).toContain("focus-visible:outline-brand");
  });

  // Sonner renders its styled list only once a toast exists, so this reads the props the
  // wrapper hands to Sonner rather than server markup.
  it("keeps the toaster's token theme when a caller passes style or toast options", () => {
    const element = Toaster({
      style: { zIndex: 70 },
      toastOptions: { duration: 2000, classNames: { toast: "px-5", title: "font-semibold" } },
      position: "bottom-center",
    });
    const props = element.props as {
      style: Record<string, unknown>;
      position: string;
      toastOptions: { duration: number; classNames: Record<string, string> };
    };
    expect(props.style).toMatchObject({
      zIndex: 70,
      "--normal-bg": "var(--color-surface)",
      "--normal-text": "var(--color-ink)",
      "--normal-border": "var(--color-line)",
      "--border-radius": "var(--radius-control)",
    });
    expect(props.position).toBe("bottom-center");
    expect(props.toastOptions.duration).toBe(2000);
    expect(props.toastOptions.classNames.title).toBe("font-semibold");
    expect(props.toastOptions.classNames.toast.split(" ").sort()).toEqual(["font-sans", "px-5", "shadow-float!"]);

    const plain = Toaster({}).props as typeof props;
    expect(plain.position).toBe("top-center");
    expect(plain.style["--normal-bg"]).toBe("var(--color-surface)");
    expect(plain.toastOptions.classNames.toast.split(" ").sort()).toEqual(["font-sans", "shadow-float!"]);
  });
});
