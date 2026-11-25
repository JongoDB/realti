import * as React from "react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckEmail, SignInForm } from "../../app/login/sign-in-form";
import { requestMagicLink } from "../../lib/auth";
import { resetApp } from "../helpers/db";

vi.mock("react", async original => ({ ...await original<typeof React>() }));
function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...nodes(tree.props.children as ReactNode)];
}

describe("docs/specs/ci-hardening.md · RLT-30 silent delivery decision", () => {
  beforeEach(resetApp);
  it("the real login action still opens Check your email after five deliveries, without Too many copy", async () => {
    const { mailer } = await resetApp();
    const email = "silent-login@example.com";
    for (let n = 0; n < 5; n++) expect(await requestMagicLink({ email, origin: "http://localhost:3000" })).toEqual({ ok: true, code: "check_email" });
    const slots: unknown[] = [];
    function render() {
      let cursor = 0;
      const spies = [
        vi.spyOn(React, "useState").mockImplementation(((initial: unknown) => {
          const index = cursor++;
          if (!(index in slots)) slots[index] = initial;
          return [slots[index], (next: unknown) => { slots[index] = next; }];
        }) as typeof React.useState),
        vi.spyOn(React, "useRef").mockImplementation(() => ({ current: null })),
        vi.spyOn(React, "useActionState").mockImplementation(((action: (previous: unknown, data: FormData) => unknown) => [null, (data: FormData) => action(null, data), false] as const) as unknown as typeof React.useActionState),
      ];
      try { return SignInForm({ callbackUrl: "/", linkError: null }); }
      finally { spies.forEach(spy => spy.mockRestore()); }
    }
    const input = nodes(render()).find(node => node.props.name === "email")!;
    (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: email } });
    const action = nodes(render()).find(node => node.type === "form")!.props.action as (data: FormData) => Promise<unknown>;
    const form = new FormData(); form.set("email", email);
    await action(form);
    const next = render();
    expect(next.type).toBe(CheckEmail);
    expect(next.props.email).toBe(email);
    const html = renderToStaticMarkup(next);
    expect(html).toContain("Check your email");
    expect(html).not.toContain("Too many");
    expect(mailer.sent).toHaveLength(5);
  });
});
