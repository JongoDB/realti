import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import { detailCopy } from "../../lib/copy/detail";
import { getDb } from "../../lib/db/client";
import { homes } from "../../lib/db/schema";
import { resetApp } from "../helpers/db";
import { buttonNames, decode, textContent } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { seedPhotos } from "./seed-detail";
import { seedRichHousehold } from "./session";

// The home page's gallery (docs/specs/listing-gallery.md § Home page): the phone hero and the
// desktop mosaic, rendered on the server. The viewer opens in the browser (listing-gallery-home.spec.ts).

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;
type Role = "buyer" | "partner" | "family" | "realtor";

// Every <img> in the markup, with its attributes (React writes referrerPolicy; HTML reads it lower-cased).
function images(html: string) {
  return [...html.matchAll(/<img\b([^>]*)>/g)].map(([, source]) =>
    Object.fromEntries(
      [...(source ?? "").matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [name?.toLowerCase(), decode(value ?? "")]),
    ),
  );
}

// The opening tag's attributes of the first element carrying data-slot="<slot>".
function slot(html: string, name: string) {
  const source = html.match(new RegExp(`<\\w+\\b([^>]*data-slot="${name}"[^>]*)>`))?.[1];
  if (source === undefined) return null;
  return Object.fromEntries([...source.matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key, decode(value ?? "")]));
}

function count(html: string, name: string) {
  return html.split(`data-slot="${name}"`).length - 1;
}

describe("docs/specs/listing-gallery.md", () => {
  describe("home page", () => {
    let rich: Rich;

    beforeEach(async () => {
      await resetApp();
      rich = await seedRichHousehold();
    });

    async function renderHome(home: keyof Rich["homes"], role: Role = "buyer") {
      const cookie = rich.cookies[role];
      setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
      return renderToStaticMarkup(
        await HomeDetailPage({
          params: Promise.resolve({ searchId: rich.searchId, homeId: rich.homes[home] }),
          searchParams: Promise.resolve({}),
        }),
      );
    }

    // The desktop mosaic's markup, from its opening tag to its matching close.
    function mosaic(html: string) {
      const start = html.lastIndexOf("<div", html.indexOf('data-slot="photo-mosaic"'));
      if (start < 0) throw new Error("no mosaic");
      let depth = 0;
      for (const tag of html.slice(start).matchAll(/<div\b|<\/div>/g)) {
        depth += tag[0] === "</div>" ? -1 : 1;
        if (depth === 0) return html.slice(start, start + (tag.index ?? 0) + tag[0].length);
      }
      throw new Error("unclosed mosaic");
    }

    it("orders the hero listing photos first, then uploads, with a count pill", async () => {
      await seedPhotos(rich.homes.dogwood, rich.users.partner, 2);
      const html = await renderHome("dogwood");
      const names = buttonNames(html);
      for (let index = 1; index <= 8; index += 1) expect(names).toContain(detailCopy.openPhoto(index, 8));
      expect(slot(html, "photo-count")).toMatchObject({ "aria-hidden": "true" });
      expect(textContent(html)).toContain("1 / 8");
      // The hero's slides in order: the six listing photos, then Pat's two.
      const hero = html.slice(0, html.indexOf('data-slot="photo-mosaic"'));
      const heroImages = images(hero);
      expect(heroImages).toHaveLength(8);
      expect(heroImages[0]).toMatchObject({ src: rich.galleries.dogwood[0], loading: "eager", referrerpolicy: "no-referrer" });
      expect(heroImages[1]?.src).toBe(rich.galleries.dogwood[1]);
      expect(heroImages.slice(2).map((image) => image.src)).toEqual(Array.from({ length: 6 }, () => undefined));
      expect(textContent(hero)).toContain("Image via Zillow");
    });

    it("lays the desktop mosaic out by gallery size: 1, 2, 3, and 5 or more", async () => {
      const cases: Array<[number, string, number]> = [
        [1, "one", 1],
        [2, "two", 2],
        [3, "three", 3],
        [4, "three", 3],
        [5, "five", 5],
        [6, "five", 5],
      ];
      for (const [size, layout, tiles] of cases) {
        await getDb()
          .update(homes)
          .set({ listingPhotoUrls: rich.galleries.dogwood.slice(0, size) })
          .where(eq(homes.id, rich.homes.dogwood));
        const part = mosaic(await renderHome("dogwood"));
        expect(slot(part, "photo-mosaic")?.["data-layout"], `${size}`).toBe(layout);
        expect(count(part, "photo-tile"), `${size}`).toBe(tiles);
        const tileNames = buttonNames(part).filter((name) => name.startsWith("Open photo"));
        expect(tileNames, `${size}`).toEqual(Array.from({ length: tiles }, (_, index) => detailCopy.openPhoto(index + 1, size)));
        expect(buttonNames(part), `${size}`).toContain(size === 1 ? "View photo" : `See all ${size} photos`);
      }
      const thirteen = mosaic(await renderHome("brantley"));
      expect(slot(thirteen, "photo-mosaic")?.["data-layout"]).toBe("five");
      expect(buttonNames(thirteen)).toContain("See all 13 photos");
      // The cover spans the left half beside a 2x2.
      expect(slot(thirteen, "photo-mosaic")?.class).toContain("grid-cols-4");
      expect(slot(thirteen, "photo-tile")?.class).toContain("col-span-2 row-span-2");
      // Old Mill has none: the placeholder, with Add photos for the household.
      const none = mosaic(await renderHome("mill"));
      expect(slot(none, "photo-mosaic")?.["data-layout"]).toBe("none");
      expect(textContent(none)).toContain("No photo yet. Add a photo you took.");
      expect(buttonNames(none)).toContain(detailCopy.addPhotos);
    });

    it("credits the cover, and a tile only when its credit differs, such as who added a household photo", async () => {
      await getDb().update(homes).set({ listingPhotoUrls: rich.galleries.dogwood.slice(0, 2) }).where(eq(homes.id, rich.homes.dogwood));
      await seedPhotos(rich.homes.dogwood, rich.users.partner, 1);
      await seedPhotos(rich.homes.dogwood, rich.users.buyer, 1, 1);
      const buyer = textContent(mosaic(await renderHome("dogwood", "buyer")));
      // Two Zillow tiles, but the second doesn't repeat the cover's credit.
      expect(buyer.match(/Image via Zillow/g)).toHaveLength(1);
      expect(buyer).toContain("Added by Pat");
      const partner = textContent(mosaic(await renderHome("dogwood", "partner")));
      expect(partner).toContain("Added by you");
      expect(partner).not.toContain("Added by Pat");
    });

    it("keeps Add photos for buyer and partner only", async () => {
      for (const role of ["buyer", "partner"] as const) {
        expect(buttonNames(mosaic(await renderHome("brantley", role))), role).toContain(detailCopy.addPhotos);
      }
      for (const role of ["realtor", "family"] as const) {
        expect(buttonNames(mosaic(await renderHome("brantley", role))), role).not.toContain(detailCopy.addPhotos);
      }
    });
  });
});
