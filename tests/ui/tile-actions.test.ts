import { describe, expect, it } from "vitest";
import { homeTileActions, searchTileActions } from "../../lib/tile-actions";

describe("docs/specs/search-management.md", () => {
  describe("search tile actions", () => {
    it.each([
      { role: "buyer", expected: ["open", "open-new-tab", "rename", "invite"] },
      { role: "partner", expected: ["open", "open-new-tab", "leave"] },
      { role: "family", expected: ["open", "open-new-tab", "leave"] },
      { role: "realtor", expected: ["open", "open-new-tab", "leave"] },
    ])("orders the available actions for $role", ({ role, expected }) => {
      expect(searchTileActions(role)).toEqual(expected);
      expect(searchTileActions(role, {})).toEqual(expected);
      expect(searchTileActions(role, { scheduled: false })).toEqual(expected);
    });

    it.each([
      { role: "buyer", expected: ["open"] },
      { role: "partner", expected: [] },
      { role: "family", expected: [] },
      { role: "realtor", expected: [] },
    ])("restricts a scheduled search for $role", ({ role, expected }) => {
      expect(searchTileActions(role, { scheduled: true })).toEqual(expected);
    });
  });

  describe.each([undefined, false, true])("home tile actions when selecting=%s", (selecting) => {
    it.each([
      { role: "buyer", hasAddress: false, canRemove: false, expected: ["open", "open-new-tab", "plan", "listing", "edit", "select"] },
      { role: "buyer", hasAddress: false, canRemove: true, expected: ["open", "open-new-tab", "plan", "listing", "edit", "select", "remove"] },
      { role: "buyer", hasAddress: true, canRemove: false, expected: ["open", "open-new-tab", "plan", "listing", "copy-address", "edit", "select"] },
      { role: "buyer", hasAddress: true, canRemove: true, expected: ["open", "open-new-tab", "plan", "listing", "copy-address", "edit", "select", "remove"] },
      { role: "partner", hasAddress: false, canRemove: false, expected: ["open", "open-new-tab", "plan", "listing", "edit", "select"] },
      { role: "partner", hasAddress: false, canRemove: true, expected: ["open", "open-new-tab", "plan", "listing", "edit", "select", "remove"] },
      { role: "partner", hasAddress: true, canRemove: false, expected: ["open", "open-new-tab", "plan", "listing", "copy-address", "edit", "select"] },
      { role: "partner", hasAddress: true, canRemove: true, expected: ["open", "open-new-tab", "plan", "listing", "copy-address", "edit", "select", "remove"] },
      { role: "family", hasAddress: false, canRemove: false, expected: ["open", "open-new-tab", "listing"] },
      { role: "family", hasAddress: false, canRemove: true, expected: ["open", "open-new-tab", "listing"] },
      { role: "family", hasAddress: true, canRemove: false, expected: ["open", "open-new-tab", "listing", "copy-address"] },
      { role: "family", hasAddress: true, canRemove: true, expected: ["open", "open-new-tab", "listing", "copy-address"] },
      { role: "realtor", hasAddress: false, canRemove: false, expected: ["open", "open-new-tab", "plan", "listing"] },
      { role: "realtor", hasAddress: false, canRemove: true, expected: ["open", "open-new-tab", "plan", "listing"] },
      { role: "realtor", hasAddress: true, canRemove: false, expected: ["open", "open-new-tab", "plan", "listing", "copy-address"] },
      { role: "realtor", hasAddress: true, canRemove: true, expected: ["open", "open-new-tab", "plan", "listing", "copy-address"] },
    ])("orders $role actions with hasAddress=$hasAddress and canRemove=$canRemove", ({ role, hasAddress, canRemove, expected }) => {
      const state = { hasAddress, canRemove, ...(selecting === undefined ? {} : { selecting }) };
      expect(homeTileActions(role, state)).toEqual(selecting ? [] : expected);
    });
  });

  it.each(["", "unknown", "agent", "lender", "title", "attorney", "inspector", "insurance", "Buyer", " buyer", "toString", "__proto__"])(
    "fails closed for the unrecognized role %j in every state",
    (role) => {
      expect(searchTileActions(role)).toEqual([]);
      expect(searchTileActions(role, {})).toEqual([]);
      for (const scheduled of [false, true]) {
        expect(searchTileActions(role, { scheduled })).toEqual([]);
      }
      for (const hasAddress of [false, true]) {
        for (const canRemove of [false, true]) {
          expect(homeTileActions(role, { hasAddress, canRemove })).toEqual([]);
          for (const selecting of [false, true]) {
            expect(homeTileActions(role, { hasAddress, canRemove, selecting })).toEqual([]);
          }
        }
      }
    },
  );

  it("keeps search state and subsequent results independent of returned-array mutations", () => {
    const state = Object.freeze({ scheduled: false });
    const actions = searchTileActions("buyer", state);
    actions.pop();
    expect(searchTileActions("buyer", state)).toEqual(["open", "open-new-tab", "rename", "invite"]);
  });

  it("keeps home state and subsequent results independent of returned-array mutations", () => {
    const state = Object.freeze({ hasAddress: true, canRemove: true, selecting: false });
    const actions = homeTileActions("buyer", state);
    actions.pop();
    expect(homeTileActions("buyer", state)).toEqual(["open", "open-new-tab", "plan", "listing", "copy-address", "edit", "select", "remove"]);
  });
});


describe("docs/specs/plan.md", () => {
  it.each(["buyer", "partner", "realtor"])("offers this home's Plan preview to %s", role => {
    expect(homeTileActions(role, { hasAddress: true, canRemove: false })).toContain("plan");
  });
  it("keeps Plan previews out of the family home menu and selection mode", () => {
    expect(homeTileActions("family", { hasAddress: true, canRemove: true })).not.toContain("plan");
    expect(homeTileActions("buyer", { hasAddress: true, canRemove: true, selecting: true })).toEqual([]);
  });
});
