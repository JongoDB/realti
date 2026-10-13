import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LoginPage from "../../app/login/page";
import { formatPostalAddress } from "../../lib/address";
import { emptyHomesList, waitingOnRealtorLabel } from "../../lib/copy";
import { guideSteps } from "../../lib/guide";
import { searchNavItems } from "../../lib/search-nav";

describe("docs/specs/buyer-brief.md", () => {
  it("keeps sign-in free of the static how-to", async () => {
    const signIn = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(signIn).toContain("Email me a sign-in link");
    expect(signIn).not.toContain("How to use Realti");

    const sent = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ sent: "1" }) }));
    expect(sent).toContain("Check your email");
    expect(sent).not.toContain("How to use Realti");
    expect(sent).not.toContain("Guide");
  });
});

describe("docs/specs/ui-facelift.md", () => {
  it("steps a buyer through the app and hides offers from family", () => {
    const buyer = guideSteps("buyer");
    const text = buyer.map((step) => step.body).join(" ");
    expect(buyer.map((step) => step.target)).toEqual(["add-home", "home", "brief", "members", "home", "offers"]);
    expect(text).toContain("Add home");
    expect(text).toContain("Read this listing");
    expect(text).toContain("Save brief");
    expect(text).toContain("Save offer");
    expect(text).toContain("Open home");
    expect(text).toContain("Remove home");
    expect(text).not.toContain("Open listing");
    expect(text).not.toContain(emptyHomesList);
    expect(text).not.toContain(waitingOnRealtorLabel);
    expect(text).not.toContain("Import");

    const partner = guideSteps("partner").map((step) => step.body).join(" ");
    expect(partner).toContain("Add home");
    expect(partner).toContain("including a draft");
    expect(partner).toContain("Remove home");
    expect(partner).not.toContain("Invite a partner");

    const family = guideSteps("family");
    const familyText = family.map((step) => step.body).join(" ");
    expect(family[0]?.target).toBe("add-home");
    expect(family.some((step) => step.path === "offers")).toBe(false);
    expect(familyText).toContain("offer requests stay with the buyer, a partner, and the realtor");
    expect(familyText).not.toContain("Save offer");
    expect(familyText).not.toContain("Remove home");
    expect(familyText).not.toContain("Import");

    const realtor = guideSteps("realtor").map((step) => step.body).join(" ");
    expect(realtor).toContain("Acknowledge");
    expect(realtor).toContain("Add home");
    expect(realtor).not.toContain("Remove home");

    expect(searchNavItems("abc", "/s/abc", { offers: true }).map((item) => item.label)).toEqual([
      "Homes",
      "Offers",
      "Add home",
      "Brief",
      "People",
    ]);
    expect(searchNavItems("abc", "/s/abc/offers", { offers: false }).map((item) => item.label)).toEqual([
      "Homes",
      "Add home",
      "Brief",
      "People",
    ]);
    expect(
      searchNavItems("abc", "/s/abc/offers", { offers: true }).find((item) => item.label === "Offers")?.current,
    ).toBe(true);
  });

  it("copies the street, city, state, and ZIP", () => {
    expect(
      formatPostalAddress({
        addressLine: "227 S Hague Ave",
        city: "Columbus",
        state: "OH",
        zip: "43204",
      }),
    ).toBe("227 S Hague Ave, Columbus, OH 43204");
    expect(formatPostalAddress({ addressLine: "215 Valley St", city: "Oakland" })).toBe("215 Valley St, Oakland");
    expect(formatPostalAddress({ city: "Columbus", state: "OH", zip: "43204" })).toBe("Columbus, OH 43204");
    expect(formatPostalAddress({})).toBe("");
  });
});
