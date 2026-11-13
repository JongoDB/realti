import * as React from "react";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IntakeForm } from "../../app/s/[searchId]/plan/intake/intake-form";
import { AnswerField } from "../../app/s/[searchId]/plan/intake/fields";
import { saveIntakeAction } from "../../app/s/[searchId]/plan/intake/actions";
import type { Field } from "../../lib/plans/read";
import { elements, textContent } from "../helpers/html";

vi.mock("react", async importOriginal => ({ ...await importOriginal<typeof React>() }));

// Server actions authenticate and access persistence; this suite tests the client boundary only.
vi.mock("../../app/s/[searchId]/plan/intake/actions", () => ({
  saveIntakeAction: vi.fn(), reportConfirmationAction: vi.fn(),
}));

type View = ComponentProps<typeof IntakeForm>["view"];
function view(fields: Field[], values: Record<string, unknown> = {}): View {
  return {
    ok: true, household: true, revision: 4, targetMoveOn: null, fields, values,
    sources: Object.fromEntries(fields.map(field => [field.key, "Entered by Bea · As of 2026-11-01"])),
    sourceDates: Object.fromEntries(fields.map(field => [field.key, "2026-11-01T12:00:00Z"])),
    home: null, savedHomes: [], confirmationMaxOn: "2026-11-12",
  };
}

function render(current: View) {
  return renderToStaticMarkup(createElement(IntakeForm, { searchId: "search", view: current }));
}

function controls(html: string) {
  return [...html.matchAll(/<(input|select|button)\b([^>]*)>/g)].map(([, tag, source]) => ({
    tag,
    attrs: Object.fromEntries([...source.matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key.toLowerCase(), value ?? ""])),
  }));
}

function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...nodes(tree.props.children as ReactNode)];
}

// Preserve the parent form's hooks across view revalidation, without a DOM or a Next server.
// Child controls still render through React; actions are exercised through the returned form.
function formSession() {
  const slots: unknown[] = [];
  return (current: View) => {
    let cursor = 0;
    const slot = (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return index;
    };
    const spies = [
      vi.spyOn(React, "useState").mockImplementation(((initial: unknown) => {
        const index = slot(initial);
        return [slots[index], (next: unknown) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
      }) as typeof React.useState),
      vi.spyOn(React, "useRef").mockImplementation(((initial: unknown) => slots[slot(() => ({ current: initial }))]) as typeof React.useRef),
      vi.spyOn(React, "useEffect").mockImplementation(() => {}),
      vi.spyOn(React, "useActionState").mockImplementation(((action: (previous: unknown, data: FormData) => Promise<unknown>, initial: unknown) => {
        const index = slot(initial);
        return [slots[index], async (data: FormData) => { slots[index] = await action(slots[index], data); }, false];
      }) as typeof React.useActionState),
    ];
    try { return IntakeForm({ searchId: "search", view: current }); }
    finally { spies.forEach(spy => spy.mockRestore()); }
  };
}

function answer(tree: ReactNode, key: string) {
  return nodes(tree).find(node => node.type === AnswerField && (node.props.field as Field).key === key)!.props as ComponentProps<typeof AnswerField>;
}

async function submit(tree: ReactNode) {
  const action = nodes(tree).find(node => node.type === "form")!.props.action as (data: FormData) => Promise<void>;
  await action(new FormData());
}

describe("docs/specs/plan.md — intake form independent review", () => {
  it.each([
    { key: "taxAttestations.homestead", label: "Homestead eligibility", type: "enum" as const, values: ["eligible", "ineligible", "unknown"], answer: "eligible" },
    { key: "home.timeZone", label: "Property time zone", type: "text" as const, answer: "America/New_York" },
  ])("keeps $key read-only with only a Not sure clear and a link to its editable professional report", ({ answer, ...field }) => {
    const html = render(view([{ ...field, askRole: "title" }], { [field.key]: answer }));
    const main = elements(html, "form")[0].html;
    const answerControls = controls(main).filter(control => control.attrs.id === `intake-${field.key}`);
    expect(answerControls).toHaveLength(1);
    expect(answerControls[0]).toMatchObject({ tag: "input", attrs: { readonly: "", value: answer } });
    expect(controls(main).filter(control => control.tag === "select" || control.attrs.type === "radio")).toEqual([]);
    expect(elements(main, "button").map(button => button.text)).toContain("Not sure");
    const link = elements(main, "a").find(link => link.text.includes("Record professional confirmation"));
    expect(link).toBeDefined();
    const detail = elements(html, "details").find(detail => `#${detail.attrs.id}` === link?.attrs.href);
    expect(detail).toBeDefined();
    expect(textContent(detail!.html)).toContain(`Confirm ${field.label}`);
    const reportControl = controls(detail!.html).find(control => control.attrs.id === `report-${field.key}-${field.key}`);
    expect(reportControl).toBeDefined();
    expect(reportControl!.attrs).not.toHaveProperty("readonly");
    expect(reportControl!.attrs).not.toHaveProperty("disabled");
  });

  it.each(["boolean", "enum", "text", "integer", "money", "event"] as const)("describes every %s answer control and professional report with its source paragraph", type => {
    const field: Field = { key: `terms.${type}`, label: `Declared ${type}`, type, askRole: "title", values: ["one", "two"] };
    const html = render(view([field]));
    const source = elements(html, "p").find(p => p.text === "Entered by Bea · As of 2026-11-01");
    expect(source?.attrs.id).toBeTruthy();
    const answerControls = controls(elements(html, "form")[0].html).filter(control =>
      control.attrs.id?.startsWith(`intake-${field.key}`) || control.attrs.name === `intake-${field.key}`,
    );
    expect(answerControls.length).toBe(type === "boolean" || type === "event" ? 3 : 1);
    const reportControls = controls(elements(html, "details")[0].html).filter(control => control.tag !== "button" && control.attrs.type !== "hidden");
    expect(reportControls.length).toBeGreaterThan(3);
    for (const control of [...answerControls, ...reportControls]) {
      expect(control.attrs["aria-describedby"]?.split(" "), JSON.stringify(control)).toContain(source!.attrs.id);
    }
    if (type === "event" || type === "money") {
      const mainInput = answerControls.find(control => control.attrs.id === `intake-${field.key}`)!;
      const descriptions = mainInput.attrs["aria-describedby"].split(" ");
      expect(descriptions).toContain(`intake-${field.key}-help`);
    }
  });

  it("uses the server's property-local maximum on every professional confirmation date", () => {
    const html = render(view([{ key: "home.timeZone", label: "Property time zone", type: "text", askRole: "title" }]));
    expect(controls(elements(html, "details")[0].html).find(control => control.attrs.id === "report-home.timeZone-date")?.attrs.max).toBe("2026-11-12");
  });

  it.each([
    ["stale_revision", "This Plan changed. Copy any answers you want to keep, then reload."],
    ["stale_context", "This home's address changed. Copy any answers you want to keep, then reload."],
  ] as const)("explains %s reload recovery while keeping current edits", async (code, text) => {
    vi.mocked(saveIntakeAction).mockResolvedValueOnce({ ok: false, code });
    const current = view([{ key: "household.financing", label: "Financing", type: "enum", askRole: "lender", values: ["cash", "va"] }]);
    const session = formSession();
    answer(session(current), "household.financing").setValue("cash");
    await submit(session(current));
    const html = renderToStaticMarkup(session(current));
    expect(elements(html, "p").find(p => p.attrs.role === "alert")?.text).toBe(text);
    expect(elements(html, "option").find(option => option.attrs.value === "cash")?.attrs).toHaveProperty("selected");
  });

  it("keeps newly revalidated fields controlled from the latest view, including false and zero", () => {
    const session = formSession();
    session(view([]));
    const current = view([
      { key: "home.units", label: "Units", type: "integer", askRole: "agent" },
      { key: "home.well", label: "Well", type: "boolean", askRole: "inspector" },
      { key: "terms.note", label: "Note", type: "text", askRole: "title" },
      { key: "events.receipt", label: "Receipt", type: "event", askRole: "title" },
    ], { "home.units": 0, "home.well": false, "events.receipt": { on: "2026-11-01", at: "2026-11-01T12:00:00Z", zone: "America/New_York" } });
    const tree = session(current);
    expect(answer(tree, "home.units").value).toBe("0");
    expect(answer(tree, "home.well").value).toBe("no");
    expect(answer(tree, "terms.note").value).toBe("");
    expect(answer(tree, "events.receipt")).toMatchObject({ value: "2026-11-01", event: { at: "2026-11-01T12:00:00Z", zone: "America/New_York" } });
  });

  it.each(["date", "instant"])("submits a newly revalidated event's edited %s with its other latest view values", async edit => {
    vi.mocked(saveIntakeAction).mockResolvedValueOnce({ ok: true, revision: 5 });
    const session = formSession();
    session(view([]));
    const field: Field = { key: "events.receipt", label: "Receipt", type: "event", askRole: "title" };
    const current = view([field], { "events.receipt": { on: "2026-11-01", at: "2026-11-01T12:00:00Z", zone: "America/New_York" } });
    const control = answer(session(current), field.key);
    if (edit === "date") control.setValue("2026-11-02");
    else control.setEvent!({ at: "2026-11-01T15:00:00Z", zone: "America/New_York" });
    await submit(session(current));
    expect(vi.mocked(saveIntakeAction).mock.lastCall?.[1]).toMatchObject({ answers: {
      "events.receipt": edit === "date"
        ? { on: "2026-11-02", at: "2026-11-01T12:00:00Z", zone: "America/New_York" }
        : { on: "2026-11-01", at: "2026-11-01T15:00:00Z", zone: "America/New_York" },
    } });
  });
});
