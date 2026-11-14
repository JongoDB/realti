import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import { createSearch } from "../../lib/searches/create-search";
import { resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

describe("docs/specs/search-management.md", () => {
  it("An owner creates a second search, sees both on /, and the sixth returns search_cap.", async () => {
    const { mailer } = await resetApp();
    const { userId } = await signIn("buyer@example.com", mailer);
    expect(await createSearch(userId, "Lake search")).toMatchObject({ ok: true });
    expect(await createSearch(userId, "City search")).toMatchObject({ ok: true });
    const html = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Lake search");
    expect(html).toContain("City search");
    expect(html).toContain('href="/searches/new"');
    for (const name of ["Third", "Fourth", "Fifth"]) {
      expect(await createSearch(userId, name)).toMatchObject({ ok: true });
    }
    expect(await createSearch(userId, "Sixth")).toEqual({ ok: false, code: "search_cap" });
  });
});
