import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSearch } from "../../lib/searches/create-search";
import { saveHome } from "../../lib/homes/commands";
import * as reader from "../../lib/property-facts/read";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import { resetApp, insertUser } from "../helpers/db";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

describe("docs/specs/property-facts.md — Census schools survive a facts read failure", () => {
  let searchId: string, homeId: string;
  beforeEach(async () => {
    const { mailer } = await resetApp();
    const actor = (await insertUser("schools-fallback@example.com")).id;
    const search = await createSearch(actor, "School fallback"); if (!search.ok) throw new Error("search"); searchId = search.searchId;
    const saved = await saveHome(actor, searchId, { url: "https://example.com/school-fallback", facts: publicAddress }); if (!saved.ok) throw new Error("home"); homeId = saved.homeId;
    await signIn("schools-fallback@example.com", mailer);
    vi.spyOn(await import("../../app/s/[searchId]/homes/census-transport"), "censusFetch").mockResolvedValue(fixtureFetch());
  });
  it.each(["returned failure", "thrown failure"])("retains Census districts when the panel cannot render after a %s", async failure => {
    const read = vi.spyOn(reader, "readHomeFacts");
    if (failure === "returned failure") read.mockResolvedValue({ ok: false, code: "unavailable" });
    else read.mockRejectedValue(new Error("private property facts query"));
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const html = renderToStaticMarkup(await HomeDetailPage({ params: Promise.resolve({ searchId, homeId }), searchParams: Promise.resolve({}) }));
      expect(html).toContain("Unified official name");
      expect(html).toContain("Unified school district");
      expect(html).not.toContain('>Property facts<');
      expect(html).not.toContain("private property facts query");
      expect(log.mock.calls.map(call => String(call[0])).join(" ")).not.toContain("private property facts query");
    } finally { read.mockRestore(); log.mockRestore(); }
  });
});
