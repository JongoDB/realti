import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import CriteriaPage from "../../app/s/[searchId]/criteria/page";
import { saveBrief } from "../../lib/brief/commands";
import { starterBrief } from "../../lib/brief/model";
import { resetApp } from "../helpers/db";
import { buttonNames, elements, textContent } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { seedRichHousehold, type SessionCookie } from "../ui/session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

function signInWith(cookie: SessionCookie) {
  setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
}

async function render(searchId: string) {
  return renderToStaticMarkup(
    await CriteriaPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({}) }),
  );
}

// Each card is a section titled by its h2; the read-only view lists its rules as sentences.
function cards(html: string) {
  return Object.fromEntries(
    elements(html, "section").map((section) => {
      const title = elements(section.html, "h2")[0]?.text ?? "";
      const sentences = elements(section.html, "li").map((item) => item.text);
      return [title, sentences];
    }),
  );
}

describe("docs/specs/ui-overhaul.md", () => {
  let rich: Rich;

  beforeEach(async () => {
    await resetApp();
    rich = await seedRichHousehold();
  });

  it("gives the buyer the saved brief as controls, with no unsaved bar until something changes", async () => {
    signInWith(rich.cookies.buyer);
    const html = await render(rich.searchId);
    const text = textContent(html);
    expect(text).not.toContain("unsaved");
    expect(text).not.toContain("isn't saved yet");
    expect(buttonNames(html)).not.toContain("Save brief");
    expect(text).not.toContain("can change the brief");

    // A set value is marked on its tile (the brand border and tint); an empty one is not.
    const tiles = elements(html, "button").filter((button) => button.attrs["data-slot"] === "brief-tile");
    expect(tiles.map((tile) => [tile.name, tile.attrs["data-set"]])).toEqual([
      ["Minimum No min", "false"],
      ["Maximum $600,000", "true"],
      ["Living area 1,700 sqft min", "true"],
      ["Living area No max max", "false"],
      ["Lot 1 acre min", "true"],
      ["Lot No max max", "false"],
    ]);
    const chips = elements(html, "button").filter((button) => button.attrs["aria-pressed"] === "true");
    expect(chips.map((chip) => chip.name)).toEqual(["Single family"]);
    expect(text).toContain("Leave all off to consider any type.");
    expect(text).toContain("Leave all off to consider any status.");
  });

  for (const role of ["partner", "family", "realtor"] as const) {
    it(`shows the ${role} the brief as sentences in the same cards, and says only Bea can change it`, async () => {
      signInWith(rich.cookies[role]);
      const html = await render(rich.searchId);
      expect(textContent(html)).toContain("Only Bea can change the brief.");
      expect(buttonNames(html)).toEqual([]);
      expect(html).not.toContain("<input");
      expect(html).not.toContain('role="radio"');
      expect(html).not.toContain('role="switch"');
      expect(html).not.toContain("disabled");
      expect(cards(html)).toEqual({
        Price: ["Price at most $600,000"],
        Rooms: ["Beds at least 3", "Baths at least 2", "Garage at least 2 stalls"],
        Size: ["Living area at least 1,700 sqft", "Lot at least 1 acre"],
        "Home type": ["Home type is Single family"],
        "Listing status": ["Any status"],
        Where: ["Anywhere"],
      });
    });
  }

  it("adds the Must have, Nice to have, and More rules cards to the read-only view when they hold rules", async () => {
    const saved = await saveBrief(rich.users.buyer, rich.searchId, {
      ...starterBrief,
      allowedCities: ["Mooresville", "Salisbury"],
      quietRoad: true,
      bonusFenced: true,
      maxHoaMonthlyCents: 0,
    });
    expect(saved).toEqual({ ok: true });
    signInWith(rich.cookies.realtor);
    const found = cards(await render(rich.searchId));
    expect(found.Where).toEqual(["City is Mooresville or Salisbury"]);
    expect(found["Must have"]).toEqual(["Quiet road"]);
    expect(found["Nice to have"]).toEqual(["Fenced yard"]);
    expect(found["More rules"]).toEqual(["HOA at most $0 a month"]);
  });
});
