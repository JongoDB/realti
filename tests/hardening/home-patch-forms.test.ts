import * as React from "react";
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AddHomeForm } from "../../app/s/[searchId]/homes/new/add-home-form";
import { EditFactsForm } from "../../app/s/[searchId]/homes/[homeId]/edit/edit-facts-form";
import { previewListingAction } from "../../app/s/[searchId]/homes/actions";
import { FactRows } from "../../app/s/[searchId]/homes/fact-fields";
import { emptyFacts } from "../../app/s/[searchId]/homes/fact-values";

vi.mock("react", async importOriginal => ({ ...await importOriginal<typeof React>() }));
vi.mock("../../app/s/[searchId]/homes/actions", () => ({
  fetchListingPhotosAction: vi.fn(), previewListingAction: vi.fn(),
  saveHomeAction: vi.fn(), importHomesAction: vi.fn(), updateHomeAction: vi.fn(),
}));
const notifications = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("../../components/ui/toaster", () => notifications);

function nodes(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!isValidElement<Record<string, unknown>>(tree)) return [];
  return [tree, ...nodes(tree.props.children as ReactNode)];
}

// The project's form-session pattern: preserve the actual component's hooks and
// invoke its actual controls, with actions/toasts replaced at the client boundary.
function session(render: () => ReactNode) {
  const slots: unknown[] = [];
  const submissions: FormData[] = [];
  const transitions: Promise<unknown>[] = [];
  return {
    submissions,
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
        vi.spyOn(React, "useMemo").mockImplementation(factory => factory()),
        vi.spyOn(React, "useSyncExternalStore").mockImplementation((_subscribe, _snapshot, serverSnapshot) => serverSnapshot!()),
        vi.spyOn(React, "useTransition").mockImplementation(() => [false, callback => { transitions.push(Promise.resolve(callback())); }]),
        vi.spyOn(React, "useActionState").mockImplementation(((_action: unknown, initial: unknown) => { const index = slot(initial); return [slots[index], (data: FormData) => { submissions.push(data); slots[index] = { ok: false, code: "validation", field: "beds" }; }, false]; }) as typeof React.useActionState),
      ];
      try { return render(); }
      finally { spies.forEach(spy => spy.mockRestore()); }
    },
    async settled() { await Promise.all(transitions.splice(0)); await Promise.resolve(); },
  };
}

function control(tree: ReactNode, predicate: (node: ReactElement<Record<string, unknown>>) => boolean) {
  const found = nodes(tree).find(predicate);
  if (!found) throw new Error("missing control");
  return found.props;
}

function paste(tree: ReactNode, value: string) {
  const input = control(tree, node => node.props.id === "listing-link");
  (input.onPaste as () => void)();
  (input.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
}

function facts(tree: ReactNode) {
  return control(tree, node => node.type === FactRows) as ComponentProps<typeof FactRows>;
}

const link = "https://www.zillow.com/homedetails/1-Main-St-Austin-TX-78701/1_zpid/";
const read = {
  ok: true as const, fetched: true as const, matched: true,
  facts: { addressLine: "1 Main St", beds: 3, priceCents: 25_000_000 },
  traits: { fenced: false }, uncertain: [], missing: [], imageUrl: null, photoUrls: [], readReceipt: "signed-read",
};
// Model the DOM's successful controls with the real field values. Only the browser
// FormData constructor is substituted; the component's submit handler filters it.
const NativeFormData = globalThis.FormData;
function submit(tree: ReactNode) {
  const data = new NativeFormData();
  for (const node of nodes(tree)) {
    if (node.props.type === "hidden") data.set(String(node.props.name), String(node.props.value));
  }
  for (const [key, value] of Object.entries(facts(tree).values)) data.set(key, value);
  class BrowserFormData extends NativeFormData {
    constructor() { super(); for (const [key, value] of data) this.set(key, value); }
  }
  vi.stubGlobal("FormData", BrowserFormData);
  try { (control(tree, node => node.type === "form").onSubmit as (event: unknown) => void)({ preventDefault() {}, currentTarget: {} }); }
  finally { vi.stubGlobal("FormData", NativeFormData); }
}
function edit(initial = { ...emptyFacts, city: "Old city", beds: "3", price: "250,000", fenced: "true", hvac: "central" }) {
  return session(() => EditFactsForm({ searchId: "search", homeId: "home", link, source: "zillow", initial, imageUrl: null, cover: null }));
}
function patch(data: FormData) {
  return Object.fromEntries([...data].filter(([key]) => key in emptyFacts));
}
function revised(tree: ReactNode) {
  return JSON.parse(String(control(tree, node => node.props.name === "revisedFields").value)) as string[];
}
async function readAgain(form: ReturnType<typeof edit>) {
  await (control(form.render(), node => typeof node.props.onClick === "function").onClick as () => Promise<void>)();
}
describe("docs/specs/ci-hardening.md · RLT-32 sparse form and receipt intent", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(previewListingAction).mockReset().mockResolvedValue(read); });
  it("retains distinct proofs across disjoint Edit rereads and replaces only the freshly supplied keys", async () => {
    vi.mocked(previewListingAction)
      .mockResolvedValueOnce({ ...read, facts: { beds: 3 }, traits: {}, readReceipt: "beds-proof" })
      .mockResolvedValueOnce({ ...read, facts: { baths: 2 }, traits: {}, readReceipt: "baths-proof" })
      .mockResolvedValueOnce({ ...read, facts: { beds: 5 }, traits: {}, readReceipt: "new-beds-proof" });
    const form = edit();
    await readAgain(form); await readAgain(form);
    submit(form.render());
    expect(JSON.parse(String(form.submissions[0].get("readReceipt")))).toEqual(["beds-proof", "baths-proof"]);
    expect(patch(form.submissions[0])).toEqual({ beds: "3", baths: "2" });
    await readAgain(form);
    facts(form.render()).onChange("beds", "5");
    submit(form.render());
    expect(JSON.parse(String(form.submissions[1].get("readReceipt")))).toEqual(["new-beds-proof", "baths-proof"]);
    expect(revised(form.render())).toContain("beds");
  });
  it("Add retains a prior proof when a later read supplies a value it does not adopt", async () => {
    vi.mocked(previewListingAction)
      .mockResolvedValueOnce({ ...read, facts: { beds: 3 }, traits: {}, readReceipt: "beds-proof" })
      .mockResolvedValueOnce({ ...read, facts: { beds: 9, baths: 2 }, traits: {}, readReceipt: "baths-proof" });
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    paste(form.render(), link); await form.settled();
    paste(form.render(), link); await form.settled();
    submit(form.render());
    expect(patch(form.submissions[0])).toMatchObject({ beds: "3", baths: "2" });
    expect(JSON.parse(String(form.submissions[0].get("readReceipt")))).toEqual(["beds-proof", "baths-proof"]);
    vi.mocked(previewListingAction).mockResolvedValue({ ok: false, code: "listing_read_rate", retryAfter: 60 });
    paste(form.render(), "https://www.redfin.com/TX/Austin/2-Main-St-78701/home/2"); await form.settled();
    expect(nodes(form.render()).filter(node => node.props.name === "readReceipt" && node.props.value)).toHaveLength(0);
  });
  it("Add posts the postal-only proof returned with a mismatched-page refusal while Edit retains its refusal", async () => {
    vi.mocked(previewListingAction).mockResolvedValue({ ok: true, fetched: false, message: "The listing site did not return the page.", readReceipt: "postal-proof" } as never);
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    paste(form.render(), link); await form.settled();
    submit(form.render());
    expect(form.submissions[0].get("readReceipt")).toBe("postal-proof");
    expect(patch(form.submissions[0])).toMatchObject({ addressLine: "1 Main St", city: "Austin", state: "TX", zip: "78701", beds: "", price: "" });
    const editing = edit(); await readAgain(editing); submit(editing.render());
    expect(patch(editing.submissions[0])).toEqual({});
    expect(editing.submissions[0].get("readReceipt")).toBeNull();
  });
  it("two stale forms submit only their different scalar and trait keys", () => {
    const a = edit(), b = edit();
    facts(a.render()).onChange("city", "New city");
    facts(b.render()).onChange("fenced", "false");
    submit(a.render()); submit(b.render());
    expect(patch(a.submissions[0])).toEqual({ city: "New city" });
    expect(patch(b.submissions[0])).toEqual({ fenced: "false" });
  });
  it("reverts disappear while zero, false and blank patches survive validation and retry", () => {
    const form = edit();
    facts(form.render()).onChange("city", "Changed");
    facts(form.render()).onChange("city", "Old city");
    facts(form.render()).onChange("beds", "0");
    facts(form.render()).onChange("fenced", "false");
    facts(form.render()).onChange("hvac", "");
    submit(form.render()); submit(form.render());
    for (const data of form.submissions) expect(patch(data)).toEqual({ beds: "0", fenced: "false", hvac: "" });
  });
  it("reread submits supplied keys even when equal to initial and tracks typing then reverting separately", async () => {
    const form = edit();
    await readAgain(form);
    facts(form.render()).onChange("beds", "4"); facts(form.render()).onChange("beds", "3");
    facts(form.render()).onChange("fenced", "false");
    const tree = form.render();
    expect(revised(tree)).toEqual(expect.arrayContaining(["beds", "traits.fenced"]));
    submit(tree);
    expect(patch(form.submissions[0])).toEqual({ addressLine: "1 Main St", beds: "3", price: "250,000", fenced: "false" });
    expect(form.submissions[0].get("readReceipt")).toBe("signed-read");
  });
  it("a fresh Add-home read owns values it fills after a previously typed value was cleared", async () => {
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    (control(form.render(), node => typeof node.props.onClick === "function").onClick as () => void)();
    facts(form.render()).onChange("beds", "4");
    facts(form.render()).onChange("beds", "");
    paste(form.render(), link); await form.settled();
    expect(facts(form.render()).values.beds).toBe("3");
    expect(revised(form.render())).not.toContain("beds");
  });
  it("Add home carries receipt and preexisting typed ownership, then invalidates it on link change", async () => {
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    (control(form.render(), node => typeof node.props.onClick === "function").onClick as () => void)();
    // Typed before reading may equal the read, and must still stay user supplied.
    facts(form.render()).onChange("beds", "3");
    paste(form.render(), link); await form.settled();
    facts(form.render()).onChange("price", "250,000");
    expect(revised(form.render())).toEqual(expect.arrayContaining(["beds", "priceCents"]));
    expect(control(form.render(), node => node.props.name === "readReceipt").value).toBe("signed-read");
    vi.mocked(previewListingAction).mockResolvedValue({ ok: false, code: "listing_read_rate", retryAfter: 60 });
    paste(form.render(), "https://www.redfin.com/TX/Austin/2-Main-St-78701/home/2"); await form.settled();
    expect(nodes(form.render()).filter(node => node.props.name === "readReceipt" && node.props.value)).toHaveLength(0);
    submit(form.render());
    expect(form.submissions[0].get("beds")).toBe("3");
    expect(form.submissions[0].get("price")).toBe("250,000");
  });
});
