import * as React from "react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeletionSignIn } from "../../app/s/[searchId]/settings/delete-search";
import { CodeForm } from "../../components/realti/code-form";

vi.mock("react", async original => ({ ...await original<typeof React>() }));
const actions = vi.hoisted(() => ({
  sendDeletionConfirmCodeAction: vi.fn(), confirmDeletionCodeAction: vi.fn(),
  scheduleSearchDeletionAction: vi.fn(), undoSearchDeletionAction: vi.fn(),
}));
vi.mock("../../app/s/[searchId]/settings/actions", () => actions);

function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...nodes(tree.props.children as ReactNode)];
}
function control(tree: ReactNode, predicate: (node: ReactElement<Record<string, unknown>>) => boolean) {
  const found = nodes(tree).find(predicate);
  if (!found) throw new Error("missing control");
  return found;
}

// Exercise the real controls with the same persistent hook slots as the project's
// form-session tests. Only the server-action boundary and browser effects are replaced.
function session() {
  const slots: unknown[] = [];
  const pending: Promise<unknown>[] = [];
  return {
    render() {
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
        vi.spyOn(React, "useTransition").mockImplementation(() => [false, callback => { pending.push(Promise.resolve(callback())); }]),
        vi.spyOn(React, "useActionState").mockImplementation(((action: (previous: unknown, data: FormData) => unknown, initial: unknown) => {
          const index = slot(initial);
          return [slots[index], (data: FormData) => { pending.push(Promise.resolve(action(slots[index], data)).then(next => { slots[index] = next; })); }, false];
        }) as typeof React.useActionState),
      ];
      try {
        const parent = DeletionSignIn({ searchId: "search", email: "buyer@example.com" });
        const form = nodes(parent).find(node => node.type === CodeForm);
        return { parent, key: form?.key, code: form ? CodeForm(form.props as React.ComponentProps<typeof CodeForm>) : null };
      } finally { spies.forEach(spy => spy.mockRestore()); }
    },
    async settled() { await Promise.all(pending.splice(0)); },
  };
}

describe("docs/specs/ci-hardening.md · RLT-30 deletion confirmation auth feedback", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it.each([
    [{ ok: false, code: "auth_rate", retryAfter: 61 }, "Too many sign-in attempts. Try again in 2 minutes."],
    [{ ok: false, code: "limit_unavailable" }, "We couldn’t check the limit. Try again in a few minutes."],
  ] as const)("shows %j feedback on resend without discarding the existing code", async (failure, message) => {
    actions.sendDeletionConfirmCodeAction.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(failure);
    const view = session();
    (control(view.render().parent, node => typeof node.props.onClick === "function").props.onClick as () => void)();
    await view.settled();
    const sent = view.render();
    (control(sent.code, node => node.props.name === "code").props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "123" } });
    (control(view.render().parent, node => typeof node.props.onClick === "function").props.onClick as () => void)();
    await view.settled();
    const refused = view.render();
    expect(control(refused.parent, node => node.props.role === "alert").props.children).toBe(message);
    expect(control(refused.code, node => node.props.name === "code").props.value).toBe("123");
    expect(refused.key).toBe(sent.key);
    expect(control(refused.parent, node => typeof node.props.onClick === "function").props.pending).toBe(false);
  });
});
