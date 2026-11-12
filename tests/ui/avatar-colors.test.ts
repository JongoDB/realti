import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import MembersPage from "../../app/s/[searchId]/members/page";
import SearchPage from "../../app/s/[searchId]/page";
import { avatarTone } from "../../components/ui/avatar";
import { getDb } from "../../lib/db/client";
import { user } from "../../lib/db/schema";
import { elements, textContent, type Element } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { resetApp } from "../helpers/db";
import { seedRichHousehold } from "./session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;

// The color an avatar is drawn in, read from its inline style.
function tone(html: string) {
  const style = html.match(/data-slot="avatar"[^>]*style="([^"]*)"/)?.[1];
  if (!style) throw new Error("no avatar");
  return style;
}

function styleOf(id: string) {
  const { bg, fg } = avatarTone(id);
  return `background-color:${bg};color:${fg}`;
}

function rowWith(items: Element[], text: string) {
  const found = items.find((item) => textContent(item.html).includes(text));
  if (!found) throw new Error(`no row with ${text}`);
  return found.html;
}

describe("docs/specs/ui-overhaul.md § Components: avatars", () => {
  let rich: Rich;

  beforeEach(async () => {
    await resetApp();
    rich = await seedRichHousehold();
    // Gran shares Rae's first name, so a color keyed by name would mix the two up.
    await getDb().update(user).set({ name: "Rae Smith" }).where(eq(user.id, rich.users.family));
    const cookie = rich.cookies.buyer;
    setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
  });

  it("gives a person the same color on the list, the home page, and People", async () => {
    const list = renderToStaticMarkup(
      await SearchPage({ params: Promise.resolve({ searchId: rich.searchId }), searchParams: Promise.resolve({}) }),
    );
    const detail = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: rich.searchId, homeId: rich.homes.dogwood }),
        searchParams: Promise.resolve({}),
      }),
    );
    const people = renderToStaticMarkup(
      await MembersPage({ params: Promise.resolve({ searchId: rich.searchId }), searchParams: Promise.resolve({}) }),
    );
    const rail = elements(list, "aside").find((item) => item.attrs["aria-label"] === "Household");
    if (!rail) throw new Error("no rail");
    const railRows = elements(rail.html, "li");
    const threadRows = elements(detail, "li");
    const peopleRows = elements(people, "li");

    for (const [userId, railText, comment, email] of [
      [rich.users.realtor, "Rae buyer's agent", "Listing agent says two showings this weekend.", "realtor@example.com"],
      [rich.users.family, "Rae family", "That porch is lovely.", "family@example.com"],
      [rich.users.partner, "Pat partner", "Saturday works.", "partner@example.com"],
    ] as const) {
      const expected = styleOf(userId);
      expect(tone(rowWith(railRows, railText)), `list rail, ${railText}`).toBe(expected);
      expect(tone(rowWith(threadRows, comment)), `home page comment, ${railText}`).toBe(expected);
      expect(tone(rowWith(peopleRows, email)), `People, ${railText}`).toBe(expected);
    }
  });
});
