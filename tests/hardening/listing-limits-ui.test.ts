import * as React from "react";
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ListingPhotosNotice } from "../../app/s/[searchId]/listing-photos-notice";
import { AddHomeForm } from "../../app/s/[searchId]/homes/new/add-home-form";
import { EditFactsForm } from "../../app/s/[searchId]/homes/[homeId]/edit/edit-facts-form";
import { fetchListingPhotosAction, previewListingAction } from "../../app/s/[searchId]/homes/actions";
import { FactRows } from "../../app/s/[searchId]/homes/fact-fields";
import { emptyFacts } from "../../app/s/[searchId]/homes/fact-values";
import { LinkStatus, ListingPreview } from "../../app/s/[searchId]/homes/listing-parts";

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
  const transitions: Promise<unknown>[] = [];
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
        vi.spyOn(React, "useMemo").mockImplementation(factory => factory()),
        vi.spyOn(React, "useSyncExternalStore").mockImplementation((_subscribe, _snapshot, serverSnapshot) => serverSnapshot!()),
        vi.spyOn(React, "useTransition").mockImplementation(() => [false, callback => { transitions.push(Promise.resolve(callback())); }]),
        vi.spyOn(React, "useActionState").mockImplementation(((_action: unknown, initial: unknown) => [slots[slot(initial)], vi.fn(), false]) as typeof React.useActionState),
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
const image = "https://photos.zillowstatic.com/fp/listing-ui-cover-cc_ft_960.jpg";
const limited = { ok: false as const, code: "listing_read_rate" as const, retryAfter: 61 };
const unavailable = { ok: false as const, code: "limit_unavailable" as const };
const read = {
  ok: true as const, fetched: true as const, matched: true,
  facts: { addressLine: "1 Main St", city: "Austin", beds: 3, priceCents: 25_000_000 },
  traits: {}, uncertain: [], missing: [], imageUrl: image, photoUrls: [image],
};

describe("docs/specs/ci-hardening.md · RLT-30 listing limit UI", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it.each([
    [limited, 1, 1, "Found photos for 1 home. You’ve reached your listing-read limit. Try again in 2 minutes, or add the home’s facts yourself."],
    [unavailable, 0, 0, "Found photos for 0 homes. We couldn’t check the limit. Try again in a few minutes."],
  ] as const)("shows partial counts and the %j explanation from the actual notice control", async (limit, found, tried, message) => {
    vi.mocked(fetchListingPhotosAction).mockResolvedValue({ ok: true, found, tried, limit });
    const notice = session(() => ListingPhotosNotice({ searchId: "search", count: 3 }));
    const tree = notice.render();
    expect(renderToStaticMarkup(tree)).toContain("Get listing photos");
    (control(tree, node => typeof node.props.onClick === "function").onClick as () => void)();
    await notice.settled();
    expect(fetchListingPhotosAction).toHaveBeenCalledExactlyOnceWith("search");
    expect(notifications.toast).toHaveBeenCalledExactlyOnceWith(message);
    expect(notifications.toast.error).not.toHaveBeenCalled();
  });

  it.each([limited, unavailable])("preserves Add home's typed facts, read facts, link and gallery when a same-link preview gets $code", async failure => {
    vi.mocked(previewListingAction).mockResolvedValueOnce(read).mockResolvedValueOnce(failure);
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    paste(form.render(), link);
    await form.settled();
    facts(form.render()).onChange("beds", "5");
    paste(form.render(), link);
    await form.settled();
    const tree = form.render();
    expect(facts(tree).values).toMatchObject({ beds: "5", addressLine: "1 Main St", price: "250,000" });
    expect(control(tree, node => node.props.name === "url").value).toBe(link);
    expect(control(tree, node => node.props.name === "imageUrl").value).toBe(image);
    expect(control(tree, node => node.props.name === "photoUrls").value).toBe(JSON.stringify([image]));
    expect(control(tree, node => node.type === ListingPreview).imageUrl).toBe(image);
    const line = control(tree, node => node.type === LinkStatus).line as { text: string };
    expect(line.text).toContain(failure.code === "listing_read_rate" ? "Try again in 2 minutes" : "We couldn’t check the limit");
    expect(line.text).not.toContain("did not return the page");
  });

  it("drops the previous link's photos and read facts on a different link, while retaining typed values after denial", async () => {
    vi.mocked(previewListingAction).mockResolvedValueOnce(read).mockResolvedValueOnce(limited);
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    paste(form.render(), link);
    await form.settled();
    facts(form.render()).onChange("beds", "5");
    paste(form.render(), "https://www.redfin.com/TX/Austin/2-Main-St-78701/home/2");
    await form.settled();
    const tree = form.render();
    expect(facts(tree).values).toMatchObject({ beds: "5", addressLine: "", price: "" });
    expect(control(tree, node => node.props.name === "imageUrl").value).toBe("");
    expect(nodes(tree).filter(node => node.props.name === "photoUrls")).toHaveLength(0);
  });

  it("still drops read-owned facts on a different link after a successful same-link refresh", async () => {
    vi.mocked(previewListingAction).mockResolvedValueOnce(read).mockResolvedValueOnce(read).mockResolvedValueOnce(limited);
    const form = session(() => AddHomeForm({ searchId: "search", names: [] }));
    paste(form.render(), link);
    await form.settled();
    facts(form.render()).onChange("beds", "5");
    paste(form.render(), link);
    await form.settled();
    paste(form.render(), "https://www.redfin.com/TX/Austin/2-Main-St-78701/home/2");
    await form.settled();
    expect(facts(form.render()).values).toMatchObject({ beds: "5", addressLine: "", price: "" });
  });

  it.each([limited, unavailable])("keeps edited facts and the prior successful re-read's photos on $code", async failure => {
    vi.mocked(previewListingAction).mockResolvedValueOnce(read).mockResolvedValueOnce(failure);
    const form = session(() => EditFactsForm({
      searchId: "search", homeId: "home", link, source: "zillow",
      initial: { ...emptyFacts, beds: "4" }, imageUrl: image, cover: null,
    }));
    await (control(form.render(), node => typeof node.props.onClick === "function").onClick as () => Promise<void>)();
    facts(form.render()).onChange("beds", "5");
    await (control(form.render(), node => typeof node.props.onClick === "function").onClick as () => Promise<void>)();
    const tree = form.render();
    expect(facts(tree).values).toMatchObject({ beds: "5", price: "250,000" });
    expect(control(tree, node => node.props.name === "imageUrl").value).toBe(image);
    expect(control(tree, node => node.props.name === "photoUrls").value).toBe(JSON.stringify([image]));
    expect(control(tree, node => node.type === ListingPreview).imageUrl).toBe(image);
  });
});
