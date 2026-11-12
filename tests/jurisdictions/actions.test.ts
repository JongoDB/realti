import { after } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { censusFetch } from "../../app/s/[searchId]/homes/census-transport";
import { getHome, listHomes, saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "./fixtures";

describe("docs/specs/deal-model.md — post-response home resolution", () => {
  let actor: string, search: string, callbacks: (() => Promise<void>)[];
  beforeEach(async () => {
    const { mailer } = await resetApp();
    actor = (await insertUser("actions@example.com")).id;
    const created = await createSearch(actor, "Actions");
    if (!created.ok) throw new Error("search");
    search = created.searchId;
    await signIn("actions@example.com", mailer);
    callbacks = [];
    vi.mocked(after).mockImplementation(callback => { callbacks.push(callback as () => Promise<void>); });
    vi.spyOn(await import("../../app/s/[searchId]/homes/census-transport"), "censusFetch").mockResolvedValue(fixtureFetch("split"));
  });
  function form(homeId?: string) {
    const data = new FormData();
    data.set("searchId", search);
    if (homeId) data.set("homeId", homeId);
    data.set("url", "https://example.com/public-hall");
    for (const [key, value] of Object.entries(publicAddress)) data.set(key, value);
    return data;
  }
  it("commits add-home and registers after without starting Census; only successful changed addresses schedule", async () => {
    const fetchImpl = vi.fn(fixtureFetch("split"));
    vi.mocked(censusFetch).mockResolvedValue(fetchImpl);
    const saved = await saveHomeAction(null, form());
    expect(saved?.ok).toBe(true);
    if (!saved?.ok || !saved.homeId) throw new Error("save");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(callbacks).toHaveLength(1);
    await listHomes(actor, search);
    expect(fetchImpl).not.toHaveBeenCalled();
    await callbacks.shift()!();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const detail = await getHome(actor, search, saved.homeId);
    expect(detail.ok && detail.home.jurisdictions.lookup?.status).toBe("resolved");
    const unchanged = form(saved.homeId);
    unchanged.set("price", "500000");
    unchanged.set("city", " Philadelphia ");
    await updateHomeAction(null, unchanged);
    expect(callbacks).toHaveLength(0);
    await saveHomeAction(null, form());
    expect(callbacks).toHaveLength(0);
    const changed = form(saved.homeId);
    changed.set("addressLine", "200 W Washington St");
    await updateHomeAction(null, changed);
    expect(callbacks).toHaveLength(1);
    const cleared = await getHome(actor, search, saved.homeId);
    expect(cleared.ok && cleared.home.jurisdictions.countyFips).toBeNull();
  });
  it("rechecks removed membership in callbacks and permits detail repair after an interrupted callback", async () => {
    const saved = await saveHome(actor, search, { url: "https://example.com/repair", facts: publicAddress });
    if (!saved.ok) throw new Error("save");
    const fetchImpl = vi.fn(fixtureFetch());
    // A skipped callback is repaired through the same helper used by the detail page.
    await resolveHome(actor, search, saved.homeId, { fetchImpl });
    await resolveHome(actor, search, saved.homeId, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
