import { afterEach, describe, expect, it, vi } from "vitest";
import * as client from "../../lib/db/client";
import { requireDealAccess, requireDocumentAccess, requirePlanAccess, requireStepAccess } from "../../lib/authz";

// No database can be opened by this test, regardless of the shell's DATABASE_URL.
describe("docs/specs/deal-model.md", () => {
  afterEach(() => vi.restoreAllMocks());
  it.each(["Plan", "Deal", "Step", "Document"])("returns unauthenticated for a %s request before opening a database", async resource => {
    const db = vi.spyOn(client, "getDb").mockImplementation(() => { throw new Error("must not open a database"); });
    const search = crypto.randomUUID();
    const id = crypto.randomUUID();
    const request = resource === "Plan" ? requirePlanAccess(null, search)
      : resource === "Deal" ? requireDealAccess(null, search, id)
      : resource === "Step" ? requireStepAccess(null, search, id, "read")
      : requireDocumentAccess(null, search, id, "read");
    await expect(request).resolves.toEqual({ ok: false, code: "unauthenticated" });
    expect(db).not.toHaveBeenCalled();
  });
});
