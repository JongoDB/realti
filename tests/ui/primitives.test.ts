import { createElement, type ComponentProps, type MouseEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Avatar, avatarTone } from "../../components/ui/avatar";
import { AvatarStack } from "../../components/ui/avatar-stack";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { segmentedSelect, segmentedValue } from "../../components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Switch, SwitchRow } from "../../components/ui/switch";
import { ToggleChip } from "../../components/ui/toggle-chip";
import { Toaster } from "../../components/ui/toaster";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { elements, textContent } from "../helpers/html";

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

  it("draws a select trigger 44px tall with the control radius and the strong line", () => {
    const html = renderToStaticMarkup(
      createElement(
        Select,
        { defaultValue: "500000" },
        createElement(
          SelectTrigger,
          { "aria-label": "Maximum price" },
          createElement(SelectValue, { placeholder: "No max" }),
        ),
        createElement(SelectContent, null, createElement(SelectItem, { value: "500000" }, "$500,000")),
      ),
    );
    const [trigger] = elements(html, "button");
    expect(trigger?.attrs.role).toBe("combobox");
    expect(trigger?.attrs["aria-label"]).toBe("Maximum price");
    expect(trigger?.attrs.type).toBe("button");
    for (const token of ["h-11", "rounded-control", "border-line-strong", "bg-surface", "text-base"]) {
      expect(trigger?.attrs.class.split(" ")).toContain(token);
    }

    const empty = renderToStaticMarkup(
      createElement(
        Select,
        null,
        createElement(SelectTrigger, { "aria-label": "Minimum price" }, createElement(SelectValue, { placeholder: "No min" })),
      ),
    );
    expect(textContent(empty)).toContain("No min");
  });

  it("floats select options on the surface with the float shadow, like the dropdown menu", () => {
    const portal = SelectContent({ children: "x" });
    const content = portal.props.children as { props: { className: string; position: string } };
    for (const token of ["rounded-control", "border-line", "bg-surface", "shadow-float"]) {
      expect(content.props.className.split(" ")).toContain(token);
    }
    expect(content.props.position).toBe("popper");
  });

  it("renders a toggle chip as a pressed button with a check, and plain when off", () => {
    const on = renderToStaticMarkup(createElement(ToggleChip, { pressed: true }, "Single family"));
    const [onButton] = elements(on, "button");
    expect(onButton?.attrs.type).toBe("button");
    expect(onButton?.attrs["aria-pressed"]).toBe("true");
    expect(onButton?.name).toBe("Single family");
    expect(onButton?.html).toContain("<svg");
    for (const token of ["rounded-full", "border-brand", "bg-brand-tint", "text-brand"]) {
      expect(onButton?.attrs.class.split(" ")).toContain(token);
    }

    const off = renderToStaticMarkup(createElement(ToggleChip, { pressed: false }, "Condo"));
    const [offButton] = elements(off, "button");
    expect(offButton?.attrs["aria-pressed"]).toBe("false");
    expect(offButton?.html).not.toContain("<svg");
    expect(offButton?.attrs.class.split(" ")).toContain("border-line-strong");
    expect(offButton?.attrs.class.split(" ")).not.toContain("bg-brand-tint");

    const loose = renderToStaticMarkup(createElement(ToggleChip, { defaultPressed: true }, "Land"));
    expect(elements(loose, "button")[0]?.attrs["aria-pressed"]).toBe("true");
  });

  it("renders a switch with its checked state, and a row that labels it with a 44px target", () => {
    const off = renderToStaticMarkup(createElement(Switch, { "aria-label": "No HOA" }));
    const [offSwitch] = elements(off, "button");
    expect(offSwitch?.attrs.role).toBe("switch");
    expect(offSwitch?.attrs["aria-checked"]).toBe("false");

    const on = renderToStaticMarkup(createElement(Switch, { "aria-label": "No HOA", checked: true }));
    expect(elements(on, "button")[0]?.attrs["aria-checked"]).toBe("true");
    expect(elements(on, "button")[0]?.attrs.class).toContain("data-[state=checked]:bg-brand");

    const row = renderToStaticMarkup(
      createElement(SwitchRow, { label: "Quiet road", description: "Not on a highway", defaultChecked: true }),
    );
    const [label] = elements(row, "label");
    const [control] = elements(row, "button");
    expect(label?.attrs.class.split(" ")).toContain("min-h-11");
    expect(label?.attrs.for).toBe(control?.attrs.id);
    expect(label?.text).toContain("Quiet road");
    expect(label?.text).toContain("Not on a highway");
    expect(control?.attrs["aria-checked"]).toBe("true");
    expect(control?.attrs["aria-describedby"]).toBeTruthy();
    expect(row).toContain(`id="${control?.attrs["aria-describedby"]}"`);
  });

  it("renders a tooltip trigger closed, and its content dark and small", () => {
    const html = renderToStaticMarkup(
      createElement(
        Tooltip,
        null,
        createElement(TooltipTrigger, null, "Bea"),
        createElement(TooltipContent, null, "Bea voted yes"),
      ),
    );
    const [trigger] = elements(html, "button");
    expect(trigger?.attrs["data-state"]).toBe("closed");
    expect(trigger?.text).toBe("Bea");
    // Closed content isn't in the page; the trigger's own text still is.
    expect(html).not.toContain("Bea voted yes");

    const portal = TooltipContent({ children: "Bea voted yes" });
    const content = portal.props.children as { props: { className: string } };
    for (const token of ["bg-ink", "text-white", "text-xs"]) {
      expect(content.props.className.split(" ")).toContain(token);
    }
  });

  it("overlaps an avatar stack, rings each avatar in its color, and names each person", () => {
    const html = renderToStaticMarkup(
      createElement(AvatarStack, {
        items: [
          { id: "member-a", name: "Bea", ring: "var(--color-yes)", label: "Bea voted yes" },
          { id: "member-b", name: "Pat" },
        ],
      }),
    );
    const [list] = elements(html, "ul");
    const items = elements(html, "li");
    expect(list).toBeTruthy();
    expect(items).toHaveLength(2);
    expect(items[0]?.attrs.class.split(" ")).toContain("-mr-1");
    expect(items[0]?.html).toContain("box-shadow:0 0 0 2px var(--color-yes)");
    expect(items[0]?.html).toContain("border-white");
    // The avatars are hidden from screen readers; the label or the name is read instead.
    expect(items[0]?.name).toBe("Bea voted yes");
    expect(items[1]?.name).toBe("Pat");
    expect(items[1]?.html).not.toContain("box-shadow");
    // A label is also the tooltip, so the first item is a tooltip trigger and the second isn't.
    expect(items[0]?.attrs["data-state"]).toBe("closed");
    expect(items[1]?.attrs["data-state"]).toBeUndefined();

    expect(renderToStaticMarkup(createElement(AvatarStack, { items: [] }))).toBe("");
  });
});
