import { describe, expect, it, vi } from "vitest";
import { applyListingSiteControlsSchema, applySchemaCli, listingSiteControlsShape, migration } from "../../scripts/apply-listing-site-controls-schema";
import { parseSwitchArgs, setSiteRead, setSiteSwitches, siteControlCli } from "../../scripts/listing-site-control";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

// docs/specs/listing-feed.md § Pre-beta mitigations (RLT-82a-1): the owner's schema and switch scripts.
describe("docs/specs/listing-feed.md · listing site controls scripts", () => {
  it("installs the table seeded with every site on, recognizes a second apply, and never re-enables a switched-off site", async () => {
    const before = await createTestDatabase({ before: migration });
    const fresh = await createTestDatabase();
    try {
      expect(await applyListingSiteControlsSchema(before)).toBe("Listing site controls installed: realtor reads on, redfin reads on, zillow reads on");
      expect(await setSiteRead(before, { site: "zillow", read: false, reason: "site asked" })).toBe("zillow reads off, display on (revision 2)");
      expect(await setSiteSwitches(before, { site: "redfin", display: false, reason: null })).toBe("redfin reads on, display off (revision 2)");
      expect(await applyListingSiteControlsSchema(before)).toBe("Listing site controls already installed; definitions match: realtor reads on, redfin reads on, zillow reads off");
      expect(await applyListingSiteControlsSchema(fresh)).toContain("already installed");
      expect(await listingSiteControlsShape(before)).toEqual(await listingSiteControlsShape(fresh));
    } finally { await before.close(); await fresh.close(); }
  });

  it("refuses a missing prerequisite and a drifted table without changing them", async () => {
    const empty = await createTestDatabase({ before: "0000_" });
    const drifted = await createTestDatabase();
    try {
      await expect(applyListingSiteControlsSchema(empty)).rejects.toThrow("stop for owner review");
      expect((await empty.query("select to_regclass('public.listing_site_controls') as name")).rows).toEqual([{ name: null }]);
      await drifted.exec("alter table listing_site_controls drop constraint listing_site_controls_reason_chk");
      await expect(applyListingSiteControlsSchema(drifted)).rejects.toThrow("stop for owner review");
    } finally { await empty.close(); await drifted.close(); }
  });

  it("previews without connecting and needs an explicit DATABASE_URL to write", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {});
      expect(log.mock.calls[0]?.[0]).toContain("DRY RUN: no connection or writes");
      await siteControlCli(["zillow", "--read", "off"], {});
      expect(log.mock.calls[1]?.[0]).toBe("DRY RUN: no connection or writes. Would set zillow reads off. Add --apply to write.");
      await siteControlCli(["realtor", "--display", "off", "--read", "on"], {});
      expect(log.mock.calls[2]?.[0]).toBe("DRY RUN: no connection or writes. Would set realtor reads on, display off. Add --apply to write.");
      await expect(siteControlCli(["zillow", "--read", "off", "--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
      await expect(applySchemaCli(["--apply"], {})).rejects.toThrow("explicit DATABASE_URL");
    } finally { log.mockRestore(); }
  });

  it("accepts only the three sites, on or off, and a bounded reason", () => {
    expect(parseSwitchArgs(["redfin", "--read", "on", "--reason", " back on "])).toEqual({ site: "redfin", read: true, reason: "back on", apply: false });
    expect(parseSwitchArgs(["zillow", "--display", "off", "--apply"])).toEqual({ site: "zillow", display: false, reason: null, apply: true });
    for (const args of [[], ["trulia", "--read", "off"], ["zillow"], ["zillow", "--read", "maybe"], ["zillow", "--read", "off", "--force"], ["zillow", "--read", "on", "--read", "off"], ["zillow", "--display", "maybe"]]) {
      expect(() => parseSwitchArgs(args)).toThrow("Usage");
    }
    expect(() => parseSwitchArgs(["zillow", "--read", "off", "--reason", "x".repeat(201)])).toThrow("200 characters");
  });

  it("the table refuses unknown sites and over-long reasons", async () => {
    const db = await createTestDatabase();
    try {
      await expect(db.query("insert into listing_site_controls (site_key) values ('trulia')")).rejects.toThrow();
      await expect(setSiteRead(db, { site: "zillow", read: false, reason: "x".repeat(201) })).rejects.toThrow();
    } finally { await db.close(); }
  });
});
