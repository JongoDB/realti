import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import { waitingOnRealtorLabel } from "../../lib/copy";
import { getDb } from "../../lib/db/client";
import { memberships } from "../../lib/db/schema";
import { countHomes, countSentIntents } from "../../lib/searches/counts";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { redirectPath } from "../helpers/redirect";
import { signIn } from "../helpers/session";

describe("docs/specs/shared-search.md", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("shows the create-search form and one realtor row without redirecting", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const otherBuyer = await insertUser("other-buyer@example.com");
    const active = await createSearch(buyer.id, "Client search");
    const removed = await createSearch(otherBuyer.id, "Hidden search");
    expect(active.ok && removed.ok).toBe(true);
    if (!active.ok || !removed.ok) return;
    const realtor = await insertUser("realtor@example.com");
    await getDb().insert(memberships).values([
      { searchId: active.searchId, userId: realtor.id, role: "realtor" },
      {
        searchId: removed.searchId,
        userId: realtor.id,
        role: "realtor",
        removedAt: new Date(),
      },
    ]);
    await signIn("realtor@example.com", mailer);

    expect(await countHomes(active.searchId)).toBe(0);
    expect(await countSentIntents(active.searchId)).toBe(0);

    const page = await HomePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain("Search name");
    expect(html).toContain(`href="/s/${active.searchId}"`);
    expect(html).not.toContain(`href="/s/${removed.searchId}"`);
    expect(html).not.toContain("Hidden search");
    expect(html).toContain(`Realtor 0 ${waitingOnRealtorLabel} 0`);
  });

  it("lists an owned search and another membership without the create form", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const client = await createSearch(buyer.id, "Client search");
    expect(client.ok).toBe(true);
    if (!client.ok) return;
    const { userId } = await signIn("realtor@example.com", mailer);
    await getDb().insert(memberships).values({
      searchId: client.searchId,
      userId,
      role: "realtor",
    });
    const owned = await createSearch(userId, "My search");
    expect(owned.ok).toBe(true);
    if (!owned.ok) return;

    const page = await HomePage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(page);
    expect(html).toContain(`href="/s/${owned.searchId}"`);
    expect(html).toContain(`href="/s/${client.searchId}"`);
    expect(html).toContain("Buyer");
    expect(html).toContain(`Realtor 0 ${waitingOnRealtorLabel} 0`);
    expect(html).not.toContain("Search name");
  });

  it("still redirects a signed-out home page to login", async () => {
    const path = await redirectPath(() => HomePage({ searchParams: Promise.resolve({}) }));
    expect(path).toBe("/login");
  });
});
