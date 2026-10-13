import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import CriteriaPage from "../../app/s/[searchId]/criteria/page";
import MembersPage from "../../app/s/[searchId]/members/page";
import OffersPage from "../../app/s/[searchId]/offers/page";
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
    };
  }

  it("sizes every section page's subtitle the same: 15px on phone, 16px on desktop", async () => {
    const rendered = await pages();
    for (const [page, html] of Object.entries(rendered)) {
      const classes = subtitleClass(html).split(/\s+/);
      expect(classes, page).toEqual(expect.arrayContaining(["text-[15px]", "lg:text-base"]));
    }
  });
});
