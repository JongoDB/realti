import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import * as logging from "../../lib/log";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

describe("docs/specs/search-management.md", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs search.created only for a committed transaction it owns", async () => {
    await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const logged = vi.spyOn(logging, "logEvent").mockImplementation(() => {});
    await getDb().transaction(async tx => {
      expect(await createSearch(buyer.id, "Caller commits", tx)).toMatchObject({ ok: true });
      expect(logged).not.toHaveBeenCalled();
    });
    await expect(getDb().transaction(async tx => {
      expect(await createSearch(buyer.id, "Caller rolls back", tx)).toMatchObject({ ok: true });
      throw new Error("abort caller transaction");
    })).rejects.toThrow("abort caller transaction");
    expect(logged).not.toHaveBeenCalled();

    const created = await createSearch(buyer.id, "Own transaction");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.code);
    expect(logged).toHaveBeenCalledExactlyOnceWith({
      msg: "search created", event: "search.created", userId: buyer.id, searchId: created.searchId,
    });
  });
});
