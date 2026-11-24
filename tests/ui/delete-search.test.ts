import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { dataRightsCopy, deletionError, deletionTimestamp } from "../../lib/copy/data-rights";
import { searchTileActions } from "../../lib/tile-actions";
import { redirectsHome } from "../../lib/searches/switcher-types";

describe("docs/specs/search-management.md · RLT-140 search deletion UI", () => {
  it("adds Delete last only for an enabled buyer and restricts scheduled menus", () => {
    expect(searchTileActions("buyer", { canDelete: true }).at(-1)).toBe("delete");
    for (const role of ["partner", "family", "realtor", "lender", "unknown"]) {
      expect(searchTileActions(role, { canDelete: true })).not.toContain("delete");
      expect(searchTileActions(role, { scheduled: true, canDelete: true })).toEqual([]);
    }
    expect(searchTileActions("buyer", { scheduled: true, canDelete: true })).toEqual(["open"]);
    expect(searchTileActions("buyer")).not.toContain("delete");
  });
  it("keeps a sole scheduled owned search on the list", () => {
    expect(redirectsHome([{ searchId: "id", name: "name", role: "buyer", owned: true, deletionRequestId: "request" }])).toBe(false);
  });
  it("explains that retrying a cancelled deletion needs a new request", () => {
    expect(deletionError("undone")).toBe("This deletion was undone. Start again if you still want to delete this search.");
  });
  it("uses approved search copy without the deferred export sentence", () => {
    expect(dataRightsCopy.body).toBe("This removes this household's homes, Plan, deal history, comments, notes and documents for everyone. Access is suspended now. You have 7 days to undo.");
    expect(JSON.stringify(dataRightsCopy)).not.toMatch(/Download an export|Delete my account|security notice|privacy policy/i);
    expect(deletionTimestamp(new Date("2026-11-24T12:34:56Z"))).toContain("12:34:56 PM UTC");
  });
  it("keeps account deletion, its wrapper and security notice out of this slice", () => {
    expect(existsSync("lib/account/delete-account.ts")).toBe(false);
    expect(existsSync("app/privacy/page.tsx")).toBe(false);
    expect(existsSync("app/security/page.tsx")).toBe(false);
    const account = readFileSync("app/account/page.tsx", "utf8");
    expect(account).not.toMatch(/Delete my account|data-rights|security notice/);
    const actions = readFileSync("app/s/[searchId]/settings/actions.ts", "utf8");
    expect(actions).not.toMatch(/scheduleAccountDeletion|deleteUser|sendSecurityNotice/);
  });
});
