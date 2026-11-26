import * as React from "react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { notificationPreferences } from "../../lib/db/schema";
import { stopOptionalEmail } from "../../lib/notifications/preferences";
import { createSearch } from "../../lib/searches/create-search";
import { DigestPreferencesForm } from "../../app/notifications/digest-preferences-form";
import { resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

vi.mock("react", async original => ({ ...await original<typeof React>() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...nodes(tree.props.children as ReactNode)];
}
function formSession(searchId: string) {
  const slots: unknown[] = [];
  let pending = false, submit!: (data: FormData) => Promise<unknown>;
  const props = { searchId, reminders: false, digest: false, copies: false, canCopy: true, remindersAllowed: true, stopAll: false };
  return { async submit() { return submit(new FormData()); }, render() {
    let cursor = 0;
    const slot = (initial: unknown) => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return i; };
    const spies = [
      vi.spyOn(React, "useState").mockImplementation(((initial: unknown) => { const i = slot(initial); return [slots[i], (next: unknown) => { slots[i] = next; }]; }) as typeof React.useState),
      vi.spyOn(React, "useRef").mockImplementation(((initial: unknown) => { const i = slot({ current: initial }); return slots[i]; }) as typeof React.useRef),
      vi.spyOn(React, "useEffect").mockImplementation(() => {}),
      vi.spyOn(React, "useActionState").mockImplementation(((action: (prev: unknown, data: FormData) => Promise<unknown>, initial: unknown) => {
        const i = slot(initial);
        submit = async data => { pending = true; try { slots[i] = await action(slots[i], data); return slots[i]; } finally { pending = false; } };
        return [slots[i], () => {}, pending];
      }) as typeof React.useActionState),
    ];
    try { return DigestPreferencesForm(props); } finally { spies.forEach(spy => spy.mockRestore()); }
  } };
}
function change(tree: ReactNode, name: string, checked: boolean) {
  const control = nodes(tree).find(node => node.props.name === name);
  if (!control) throw new Error("missing form control");
  (control.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked } });
}

describe("docs/specs/notifications.md — combined preference form state", () => {
  let actor: string, searchId: string;
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    const { mailer } = await resetApp(); actor = (await signIn("digest-form@example.com", mailer)).userId;
    const search = await createSearch(actor, "Private form fixture"); if (!search.ok) throw new Error("fixture search failed");
    searchId = search.searchId;
  });
  it("uses the real action and saves only an explicitly checked digest", async () => {
    const form = formSession(searchId); change(form.render(), "digest", true); form.render();
    expect(await form.submit()).toEqual({ ok: true });
    expect((await getDb().select().from(notificationPreferences))[0]).toMatchObject({ userId: actor, digest: true, reminders: false, copies: false });
  });
  it("retains all attempted choices when stop-all wins after the form was rendered", async () => {
    const form = formSession(searchId);
    for (const name of ["reminders", "copies", "digest"]) change(form.render(), name, true);
    await stopOptionalEmail(actor); form.render();
    expect(await form.submit()).toEqual({ ok: false });
    const tree = nodes(form.render());
    for (const name of ["reminders", "copies", "digest"]) expect(tree.find(node => node.props.name === name)?.props.checked).toBe(true);
    expect(tree.find(node => node.props.role === "alert")).toBeDefined();
    expect((await getDb().select().from(notificationPreferences))).toEqual([]);
    change(form.render(), "reminders", false);
    expect(nodes(form.render()).find(node => node.props.name === "copies")?.props.checked).toBe(false);
    expect(nodes(form.render()).find(node => node.props.name === "digest")?.props.checked).toBe(true);
  });
  it("keeps one status region and clears its previous message while each real repeat save is pending", async () => {
    const form = formSession(searchId), region = () => nodes(form.render()).find(node => node.props.role === "status");
    expect(region()?.props.children ?? "").toBe("");
    change(form.render(), "digest", true);
    for (let i = 0; i < 2; i++) {
      form.render(); const saving = form.submit();
      expect(region()).toBeDefined(); expect(region()?.props.children ?? "").toBe("");
      expect(await saving).toEqual({ ok: true });
      expect(region()?.props.children).toBe("Email preferences saved.");
    }
    expect((await getDb().select().from(notificationPreferences))[0]).toMatchObject({ digest: true, reminders: false, copies: false, revision: 2 });
  });
});
