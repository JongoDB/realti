import { describe, expect, it } from "vitest";
import { GET } from "../../app/api/v1/searches/[searchId]/homes/route";
import { apiResponseSchema } from "../../lib/api/v1/common";
import { homesListDataSchema, homesListResponseSchema } from "../../lib/api/v1/homes";
import { createSearch } from "../../lib/searches/create-search";
import { listSearchSwitcher, redirectsHome } from "../../lib/searches/switcher";
import { apiFixture, refusal } from "./fixtures";

async function response(f: Awaited<ReturnType<typeof apiFixture>>, role: "buyer" | "partner") {
  const result = await GET(f.request(role, ""), { params: Promise.resolve({ searchId: f.searchId }) });
  expect(result.status).toBe(200);
  return result.json();
}

describe("docs/specs/native-apps.md · native All searches switcher parity", () => {
  it("uses the layout's switcher helper for lone owners, other members and owners of multiple searches", async () => {
    const f = await apiFixture();
    for (const [role, expected] of [["buyer", false], ["partner", true]] as const) {
      const raw = await response(f, role);
      expect(raw.data).toHaveProperty("allSearches", expected);
      expect(raw.data.allSearches).toBe(!redirectsHome((await listSearchSwitcher(f.actors[role].userId)).rows));
    }
    const second = await createSearch(f.actors.buyer.userId, "Another search");
    if (!second.ok) throw new Error(second.code);
    const raw = await response(f, "buyer");
    expect(raw.data).toHaveProperty("allSearches", true);
    expect(raw.data.allSearches).toBe(!redirectsHome((await listSearchSwitcher(f.actors.buyer.userId)).rows));
  });

  it("keeps the field optional, drops invalid switcher state and permits old clients to ignore both additive fields", async () => {
    const raw = await response(await apiFixture(), "buyer");
    expect(raw.data).toHaveProperty("allSearches", false);
    const { nav, allSearches, ...oldData } = raw.data;
    expect(nav.length).toBeGreaterThan(0);
    expect(allSearches).toBe(false);
    const olderServer = homesListResponseSchema.parse({ ok: true, data: oldData });
    expect(olderServer.ok && olderServer.data.allSearches).toBeUndefined();
    const invalid = homesListResponseSchema.parse({ ok: true, data: { ...raw.data, allSearches: "yes" } });
    expect(invalid.ok && invalid.data.allSearches).toBeUndefined();
    expect(invalid.ok && invalid.data.homes).toEqual(raw.data.homes);
    const oldClient = apiResponseSchema(homesListDataSchema.omit({ nav: true, allSearches: true }));
    expect(oldClient.parse(raw)).toEqual({ ok: true, data: oldData });
  });

  it("does not disclose switcher state without an active membership", async () => {
    const f = await apiFixture();
    for (const role of ["anonymous", "nonmember", "removed"] as const) {
      const denied = refusal(role)!;
      const result = await GET(f.request(role, ""), { params: Promise.resolve({ searchId: f.searchId }) });
      expect(result.status).toBe(denied.status);
      expect(await result.json()).toEqual({ ok: false, code: denied.code });
    }
  });
});
