import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import CriteriaPage from "../../app/s/[searchId]/criteria/page";
import MembersPage from "../../app/s/[searchId]/members/page";
import OffersPage from "../../app/s/[searchId]/offers/page";
import SettingsPage from "../../app/s/[searchId]/settings/page";
import { elements } from "../helpers/html";
import { resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { seedRichHousehold } from "./session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

// The class of the paragraph right under the page's h1: the page subtitle.
function subtitleClass(html: string) {
  const found = html.match(/<\/h1>\s*<p class="([^"]*)"/)?.[1];
  if (!found) throw new Error("no subtitle under the h1");
  return found;
}

describe("docs/specs/ui-overhaul.md § Design system: type", () => {
  let rich: Rich;

  beforeEach(async () => {
    await resetApp();
    rich = await seedRichHousehold();
    const cookie = rich.cookies.buyer;
    setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
  });

  async function pages() {
    const params = Promise.resolve({ searchId: rich.searchId });
    return {
      offers: renderToStaticMarkup(await OffersPage({ params, searchParams: Promise.resolve({}) })),
      people: renderToStaticMarkup(await MembersPage({ params, searchParams: Promise.resolve({}) })),
      brief: renderToStaticMarkup(await CriteriaPage({ params, searchParams: Promise.resolve({}) })),
      settings: renderToStaticMarkup(await SettingsPage({ params })),
    };
  }

  it("sizes every section page's subtitle the same: 15px on phone, 16px on desktop", async () => {
    const rendered = await pages();
    for (const [page, html] of Object.entries(rendered)) {
      const classes = subtitleClass(html).split(/\s+/);
      expect(classes, page).toEqual(expect.arrayContaining(["text-[15px]", "lg:text-base"]));
    }
  });

  it("frames Offers, People, Brief, and Settings the same way at 390 and 1280", async () => {
    const rendered = await pages();
    const mains = Object.values(rendered).map((html) => html.match(/<main class="([^"]*)"/)?.[1]);
    expect(new Set(mains).size).toBe(1);
    for (const [page, html] of Object.entries(rendered)) {
      // The title block: 16px gutters and 8px above on phone, flush in the desktop container.
      const header = html.match(/<div class="([^"]*)"><(?:div class="[^"]*"><)?h1/)?.[1] ?? "";
      expect(header.split(/\s+/), page).toEqual(expect.arrayContaining(["px-4", "pt-2", "lg:px-0", "lg:pt-0"]));
    }
  });

  it("gives Settings People's title area and a max-w-2xl column, not a lone narrow card", async () => {
    const { settings, people } = await pages();
    expect(subtitleClass(settings)).toBe(subtitleClass(people));
    const section = elements(settings, "section")[0];
    expect(section?.attrs.class.split(/\s+/)).toContain("lg:max-w-2xl");
    // The section is titled above its card, as People's sections are.
    expect(section?.html).toMatch(/^<h2[^>]*>Search name<\/h2><div class="[^"]*rounded-card/);
  });
});
