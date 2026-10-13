import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  emptyFilters,
  listCounts,
  parseListState,
  serializeListState,
  toVoteCounts,
  visibleHomes,
  withVote,
  type ListHome,
} from "../../app/s/[searchId]/list-view";
import { blankBrief } from "../../lib/brief/model";
import { briefChips, listCopy, shortMoney } from "../../lib/copy/list";
import type { Fit } from "../../lib/brief/score";
import type { ListVoter } from "../../lib/homes/collaborate";

const fit = (pass: number, fail: number, unknown: number): Fit => ({ pass, fail, unknown, total: pass + fail + unknown });

const bea = { userId: "u-bea", name: "Bea", role: "buyer" } as const;
const pat = { userId: "u-pat", name: "Pat", role: "partner" } as const;
const rae = { userId: "u-rae", name: "Rae", role: "realtor" } as const;

function voter(person: Omit<ListVoter, "vote">, vote: ListVoter["vote"]): ListVoter {
  return { ...person, vote };
}

function home(id: string, patch: Partial<ListHome>): ListHome {
  return {
    id,
    addressLine: `${id} Main St`,
    city: "Concord",
    state: "NC",
    zip: "28025",
    status: "active",
    propertyType: "single_family",
    source: "zillow",
    displayHost: "zillow.com",
    beds: 3,
    baths: 2,
    priceCents: 40_000_000,
    matchOverall: "unevaluated",
    myVote: null,
    addedByUserId: bea.userId,
    addedByName: "Bea",
    createdAt: "2026-10-01T12:00:00.000Z",
    pile: "worth",
    fit: fit(7, 0, 0),
    voters: [],
    ...patch,
  };
}

// The mockup's four homes (docs/mockups/Main.dc.html), as Bea sees them.
const dogwood = home("dogwood", {
  priceCents: 51_500_000,
  beds: 4,
  createdAt: "2026-10-11T12:00:00.000Z",
  myVote: "yes",
  voters: [voter(bea, "yes"), voter(pat, "yes"), voter(rae, "maybe")],
});
const saddle = home("saddle", {
  priceCents: 48_900_000,
  pile: "check",
  fit: fit(6, 0, 1),
  createdAt: "2026-10-12T12:00:00.000Z",
  voters: [voter(pat, "maybe"), voter(rae, "yes")],
});
const brantley = home("brantley", { priceCents: 43_990_000, createdAt: "2026-10-13T09:00:00.000Z" });
const mill = home("mill", {
  priceCents: 45_500_000,
  status: "pending",
  pile: "ruled",
  fit: fit(5, 1, 1),
  beds: 4,
  createdAt: "2026-10-09T12:00:00.000Z",
  myVote: "no",
  voters: [voter(bea, "no"), voter(pat, "maybe")],
});
const homes = [dogwood, saddle, brantley, mill];

describe("docs/specs/ui-overhaul.md", () => {
  describe("homes list state in the URL", () => {
    it("reads the pile, sort, search, group, and filters, dropping values it can't use", () => {
      const state = parseListState({
        view: "turn",
        sort: "price-asc",
        q: "  oak  ",
        group: "city",
        myVote: "maybe",
        status: "pending",
        propertyType: "condo",
        site: "redfin",
        addedBy: "0b0f8a52-3d1e-4c47-9a57-5a1f8e0f6a11",
        minBeds: "3",
        minBaths: "1.5",
        maxPrice: "600,000",
        addedFrom: "2026-10-01",
        addedThrough: "2026-10-31",
      });
      expect(state).toEqual({
        q: "oak",
        view: "turn",
        sort: "price-asc",
        group: "city",
        filters: {
          myVote: "maybe",
          status: "pending",
          propertyType: "condo",
          site: "redfin",
          addedBy: "0b0f8a52-3d1e-4c47-9a57-5a1f8e0f6a11",
          minBeds: "3",
          minBaths: "1.5",
          maxPrice: "600,000",
          addedFrom: "2026-10-01",
          addedThrough: "2026-10-31",
        },
      });

      const junk = parseListState({
        view: "nope",
        sort: "cheap",
        q: "x".repeat(201),
        group: "pile",
        myVote: "sure",
        status: "gone",
        propertyType: "castle",
        site: "craigslist",
        addedBy: "not-a-uuid",
        minBeds: "three",
        minBaths: "-1",
        maxPrice: "a lot",
        addedFrom: "2026-02-31",
        addedThrough: "tomorrow",
        match: "pass",
      });
      expect(junk).toEqual({ q: "", view: "all", sort: "fit", group: "", filters: emptyFilters });
    });

    it("takes the first of repeated params and reads the old maxPriceCents", () => {
      expect(parseListState({ view: ["ruled", "worth"], maxPriceCents: "60000000" })).toMatchObject({
        view: "ruled",
        filters: { maxPrice: "600000" },
      });
    });

    it("writes only what differs from the defaults", () => {
      expect(serializeListState(parseListState({}))).toBe("");
      const state = parseListState({ view: "worth", sort: "new", q: "oak st", minBeds: "3", group: "site" });
      expect(serializeListState(state)).toBe("q=oak+st&view=worth&sort=new&group=site&minBeds=3");
      expect(parseListState(Object.fromEntries(new URLSearchParams(serializeListState(state))))).toEqual(state);
    });

    it("counts each active filter once", () => {
      expect(activeFilterCount(emptyFilters)).toBe(0);
      expect(activeFilterCount({ ...emptyFilters, status: "pending", minBeds: "3" })).toBe(2);
      expect(activeFilterCount({ ...emptyFilters, addedFrom: "2026-10-01", addedThrough: "2026-10-31" })).toBe(2);
    });
  });

  describe("homes list piles, sort, and counts", () => {
    const state = parseListState({});

    it("sorts best fit first, then newest, and counts every pile", () => {
      expect(visibleHomes(homes, state, true).map((item) => item.id)).toEqual(["brantley", "dogwood", "saddle", "mill"]);
      expect(listCounts(homes, state, true)).toEqual({ all: 4, turn: 2, worth: 2, check: 1, ruled: 1 });
    });

    it("shows one pile, or the homes waiting on the viewer's vote", () => {
      expect(visibleHomes(homes, { ...state, view: "turn" }, true).map((item) => item.id)).toEqual(["brantley", "saddle"]);
      expect(visibleHomes(homes, { ...state, view: "check" }, true).map((item) => item.id)).toEqual(["saddle"]);
      expect(visibleHomes(homes, { ...state, view: "ruled" }, true).map((item) => item.id)).toEqual(["mill"]);
    });

    it("ignores the piles without a brief", () => {
      expect(visibleHomes(homes, { ...state, view: "worth" }, false)).toHaveLength(4);
      expect(listCounts(homes, state, false)).toEqual({ all: 4, turn: 2, worth: 0, check: 0, ruled: 0 });
    });

    it("sorts by price and newest", () => {
      expect(visibleHomes(homes, { ...state, sort: "price-asc" }, true).map((item) => item.id)).toEqual([
        "brantley",
        "mill",
        "saddle",
        "dogwood",
      ]);
      expect(visibleHomes(homes, { ...state, sort: "new" }, true).map((item) => item.id)).toEqual([
        "brantley",
        "saddle",
        "dogwood",
        "mill",
      ]);
    });

    it("narrows by the search and the filters before counting", () => {
      const pending = { ...state, filters: { ...emptyFilters, status: "pending" } };
      expect(visibleHomes(homes, pending, true).map((item) => item.id)).toEqual(["mill"]);
      expect(listCounts(homes, pending, true)).toEqual({ all: 1, turn: 0, worth: 0, check: 0, ruled: 1 });
      const fourBeds = { ...state, q: "main", filters: { ...emptyFilters, minBeds: "4", maxPrice: "500,000" } };
      expect(visibleHomes(homes, fourBeds, true).map((item) => item.id)).toEqual(["mill"]);
    });
  });

  describe("a vote from the list", () => {
    it("adds the viewer's vote in role order, changes it, and clears it", () => {
      const voted = withVote(homes, "saddle", bea, "yes");
      const card = voted.find((item) => item.id === "saddle");
      expect(card?.myVote).toBe("yes");
      expect(card?.voters.map((item) => `${item.name} ${item.vote}`)).toEqual(["Bea yes", "Pat maybe", "Rae yes"]);
      expect(voted.find((item) => item.id === "dogwood")).toBe(dogwood);

      const changed = withVote(voted, "saddle", bea, "no");
      expect(changed.find((item) => item.id === "saddle")?.voters.map((item) => `${item.name} ${item.vote}`)).toEqual([
        "Bea no",
        "Pat maybe",
        "Rae yes",
      ]);

      const cleared = withVote(changed, "saddle", bea, null);
      expect(cleared.find((item) => item.id === "saddle")).toMatchObject({ myVote: null, voters: saddle.voters });
    });

    it("counts the homes each member still has to vote on", () => {
      const counts = toVoteCounts(homes, [bea.userId, pat.userId, rae.userId, "u-gran"]);
      expect(Object.fromEntries(counts)).toEqual({ "u-bea": 2, "u-pat": 1, "u-rae": 2, "u-gran": 4 });
    });
  });

  describe("homes list copy", () => {
    it("says how many are saved and waiting", () => {
      expect(listCopy.saved(4)).toBe("4 saved");
      expect(listCopy.summary(4, 2)).toBe("4 saved. 2 are waiting on your vote.");
      expect(listCopy.summary(4, 1)).toBe("4 saved. 1 is waiting on your vote.");
      expect(listCopy.summary(4, 0)).toBe("4 saved. You're all caught up.");
      expect(listCopy.summary(0, 0)).toBe("0 saved.");
      expect(listCopy.results(1)).toBe("1 home");
      expect(listCopy.results(3)).toBe("3 homes");
      expect(listCopy.filters.show(1)).toBe("Show 1 home");
      expect(listCopy.filters.show(12)).toBe("Show 12 homes");
      expect(listCopy.filters.button(0)).toBe("Filters");
      expect(listCopy.filters.button(2)).toBe("Filters, 2 active");
    });

    it("shortens money for chips", () => {
      expect(shortMoney(60_000_000)).toBe("$600k");
      expect(shortMoney(43_750_000)).toBe("$437.5k");
      expect(shortMoney(125_000_000)).toBe("$1.25M");
      expect(shortMoney(200_000_000)).toBe("$2M");
      expect(shortMoney(95_000)).toBe("$950");
    });

    it("turns the brief into short chips in the mockup's order", () => {
      expect(
        briefChips({
          ...blankBrief,
          maxPriceCents: 60_000_000,
          minBeds: 3,
          minBaths: 2,
          minSqft: 1700,
          minAcres: 1,
          minGarageStalls: 2,
          allowedPropertyTypes: ["single_family"],
        }),
      ).toEqual(["Up to $600k", "3+ beds", "2+ baths", "1,700+ sqft", "1+ acre", "2-car garage", "Single family"]);

      expect(
        briefChips({
          ...blankBrief,
          minPriceCents: 30_000_000,
          maxPriceCents: 60_000_000,
          minBeds: 1,
          maxBeds: 4,
          minBaths: 1.5,
          minAcres: 0.5,
          maxAcres: 5,
          allowedPropertyTypes: ["condo", "townhouse"],
          allowedCities: ["Concord"],
          hoaNone: true,
        }),
      ).toEqual([
        "$300k–$600k",
        "1–4 beds",
        "1.5+ baths",
        "0.5–5 acres",
        "Condo",
        "Townhouse",
        "City is Concord",
        "No HOA",
      ]);
      expect(briefChips(blankBrief)).toEqual([]);
    });
  });
});
