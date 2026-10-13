import { describe, expect, it } from "vitest";
import { searchNavItems } from "../../lib/search-nav";

const all = { offers: true };

describe("docs/specs/ui-overhaul.md", () => {
  it("gives the buyer Homes, Offers, Add home, Brief, and People, with Homes current on the list", () => {
    const items = searchNavItems("abc", "/s/abc", all);
    expect(items.map((item) => item.label)).toEqual(["Homes", "Offers", "Add home", "Brief", "People"]);
    expect(items.map((item) => item.key)).toEqual(["homes", "offers", "add", "brief", "people"]);
    expect(items.map((item) => item.href)).toEqual([
      "/s/abc",
      "/s/abc/offers",
      "/s/abc/homes/new",
      "/s/abc/criteria",
      "/s/abc/members",
    ]);
    expect(items.filter((item) => item.current).map((item) => item.key)).toEqual(["homes"]);
  });

  it("drops the Offers tab when offers are off", () => {
    const items = searchNavItems("abc", "/s/abc", { offers: false });
    expect(items.map((item) => item.label)).toEqual(["Homes", "Add home", "Brief", "People"]);
    expect(items.some((item) => item.key === "offers")).toBe(false);
  });

  it("makes Add home current only on the add page", () => {
    const items = searchNavItems("abc", "/s/abc/homes/new", all);
    expect(items.find((item) => item.key === "add")?.current).toBe(true);
    expect(items.find((item) => item.key === "homes")?.current).toBe(false);
  });

  it("keeps Homes current on a home's own pages", () => {
    const detail = searchNavItems("abc", "/s/abc/homes/123", all);
    expect(detail.filter((item) => item.current).map((item) => item.key)).toEqual(["homes"]);
    const edit = searchNavItems("abc", "/s/abc/homes/123/edit", all);
    expect(edit.filter((item) => item.current).map((item) => item.key)).toEqual(["homes"]);
  });

  it("makes People current on the members page", () => {
    const items = searchNavItems("abc", "/s/abc/members", all);
    expect(items.filter((item) => item.current).map((item) => item.key)).toEqual(["people"]);
  });

  it("makes Offers and Brief current on their own pages", () => {
    expect(searchNavItems("abc", "/s/abc/offers", all).find((item) => item.current)?.key).toBe("offers");
    expect(searchNavItems("abc", "/s/abc/criteria", all).find((item) => item.current)?.key).toBe("brief");
  });

  it("badges Offers only with a positive count", () => {
    const badged = searchNavItems("abc", "/s/abc", { offers: true, offersBadge: 2 });
    expect(badged.find((item) => item.key === "offers")?.badge).toBe(2);

    const zero = searchNavItems("abc", "/s/abc", { offers: true, offersBadge: 0 });
    const offers = zero.find((item) => item.key === "offers");
    expect(offers).toBeDefined();
    expect(offers && "badge" in offers).toBe(false);

    const unset = searchNavItems("abc", "/s/abc", all);
    expect(unset.every((item) => !("badge" in item))).toBe(true);
  });
});
