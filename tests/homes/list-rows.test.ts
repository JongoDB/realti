import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { saveBrief } from "../../lib/brief/commands";
import { missSentence } from "../../lib/brief/miss";
import { blankBrief, starterBrief, type BuyerBrief } from "../../lib/brief/model";
import { briefFit, scoreBrief, type BriefHome } from "../../lib/brief/score";
import { getDb } from "../../lib/db/client";
import { memberships, user } from "../../lib/db/schema";
import { addComment, addHouseholdNote, deleteComment, setVote } from "../../lib/homes/collaborate";
import { listHomes, saveHome, type HomeListItem } from "../../lib/homes/commands";
import { removeMember } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";

// The brief from the mockups: seven required rules.
const mockupBrief: BuyerBrief = {
  ...blankBrief,
  maxPriceCents: 60_000_000,
  minBeds: 3,
  minBaths: 2,
  minSqft: 1700,
  minAcres: 1,
  minGarageStalls: 2,
  allowedPropertyTypes: ["single_family"],
};

const fullFit = {
  priceCents: 51_500_000,
  beds: 4,
  baths: 3,
  sqft: 3180,
  lotSqft: 91_476,
  propertyType: "single_family",
  traits: { garageStalls: 2 },
};

const bareHome: BriefHome = {
  propertyType: null,
  status: null,
  lotSqft: null,
  sqft: null,
  beds: null,
  baths: null,
  priceCents: null,
  hoaMonthlyCents: null,
  traits: {},
};

function firstFail(brief: BuyerBrief, home: BriefHome) {
  const rule = scoreBrief(brief, home).rules.find((item) => item.kind === "required" && item.result === "fail");
  if (!rule) throw new Error("expected a failed rule");
  return missSentence(brief, rule, home);
}

describe("docs/specs/ui-overhaul.md", () => {
  describe("brief fit and the miss sentence", () => {
    it("counts passed, failed, and unknown required rules, and leaves extras out", () => {
      const scored = scoreBrief(
        { ...mockupBrief, bonusFenced: true },
        { ...bareHome, priceCents: 45_500_000, beds: 4, baths: 2.5, sqft: 2640, lotSqft: 26_136, propertyType: "single_family" },
      );
      expect(briefFit(scored)).toEqual({ pass: 5, fail: 1, unknown: 1, total: 7 });
    });

    it("has no fit when the brief has no required rules", () => {
      expect(briefFit(scoreBrief(blankBrief, bareHome))).toBeNull();
      expect(briefFit(scoreBrief({ ...blankBrief, bonusFenced: true }, bareHome))).toBeNull();
    });

    it("says what missed in a short sentence", () => {
      expect(firstFail(mockupBrief, { ...bareHome, lotSqft: 26_136 })).toBe("Lot is under 1 acre");
      expect(firstFail({ ...blankBrief, minAcres: 2.5 }, { ...bareHome, lotSqft: 43_560 })).toBe("Lot is under 2.5 acres");
      expect(firstFail({ ...blankBrief, maxAcres: 5 }, { ...bareHome, lotSqft: 435_600 })).toBe("Lot is over 5 acres");
      expect(firstFail(mockupBrief, { ...bareHome, priceCents: 61_000_000 })).toBe("Price is over $600,000");
      expect(firstFail({ ...blankBrief, minPriceCents: 20_000_000 }, { ...bareHome, priceCents: 100 })).toBe(
        "Price is under $200,000",
      );
      expect(firstFail(mockupBrief, { ...bareHome, beds: 2 })).toBe("Fewer than 3 beds");
      expect(firstFail({ ...blankBrief, minBeds: 1 }, { ...bareHome, beds: 0 })).toBe("Fewer than 1 bed");
      expect(firstFail({ ...blankBrief, maxBaths: 2 }, { ...bareHome, baths: 3 })).toBe("More than 2 baths");
      expect(firstFail(mockupBrief, { ...bareHome, sqft: 1500 })).toBe("Living area is under 1,700 sqft");
      expect(firstFail(mockupBrief, { ...bareHome, traits: { garageStalls: 1 } })).toBe("Fewer than 2 garage stalls");
      expect(firstFail(mockupBrief, { ...bareHome, propertyType: "condo" })).toBe("Condo isn't in the brief");
      expect(firstFail({ ...blankBrief, allowedStatuses: ["active"] }, { ...bareHome, status: "pending" })).toBe(
        "Pending isn't in the brief",
      );
      expect(firstFail({ ...blankBrief, allowedCities: ["Mooresville"] }, { ...bareHome, city: "Concord" })).toBe(
        "Concord isn't in the brief",
      );
      expect(firstFail({ ...blankBrief, allowedZips: ["28115"] }, { ...bareHome, zip: "28025" })).toBe(
        "ZIP 28025 isn't in the brief",
      );
      expect(firstFail({ ...blankBrief, minYearBuilt: 1990 }, { ...bareHome, yearBuilt: 1962 })).toBe("Built before 1990");
      expect(firstFail({ ...blankBrief, maxHoaMonthlyCents: 10_000 }, { ...bareHome, hoaMonthlyCents: 25_000 })).toBe(
        "HOA is over $100 a month",
      );
      expect(firstFail({ ...blankBrief, hoaNone: true }, { ...bareHome, traits: { hoa: "yes" } })).toBe("Has an HOA");
      expect(firstFail({ ...blankBrief, quietRoad: true }, { ...bareHome, traits: { road: "highway" } })).toBe(
        "Not on a quiet road",
      );
      expect(firstFail({ ...blankBrief, outsideCity: true }, { ...bareHome, traits: { jurisdiction: "inside_city" } })).toBe(
        "Inside city limits",
      );
    });
  });

  describe("list rows", () => {
    let buyerId: string;
    let partnerId: string;
    let familyId: string;
    let realtorId: string;
    let searchId: string;

    beforeEach(async () => {
      await resetApp();
      const buyer = await insertUser("bea-rows@example.com");
      const partner = await insertUser("pat-rows@example.com");
      const family = await insertUser("gran-rows@example.com");
      const realtor = await insertUser("rae-rows@example.com");
      const created = await createSearch(buyer.id, "Rows");
      if (!created.ok) throw new Error("search");
      buyerId = buyer.id;
      partnerId = partner.id;
      familyId = family.id;
      realtorId = realtor.id;
      searchId = created.searchId;
      await getDb().update(user).set({ name: "Bea" }).where(eq(user.id, buyerId));
      await getDb().update(user).set({ name: "Pat" }).where(eq(user.id, partnerId));
      await getDb().update(user).set({ name: "Gran" }).where(eq(user.id, familyId));
      // Rae has no display name, so she shows as her email.
      await getDb().insert(memberships).values([
        { searchId, userId: realtorId, role: "realtor" },
        { searchId, userId: familyId, role: "family" },
        { searchId, userId: partnerId, role: "partner" },
      ]);
    });

    async function save(url: string, facts?: Parameters<typeof saveHome>[2]["facts"]) {
      const saved = await saveHome(buyerId, searchId, { url, facts });
      if (!saved.ok) throw new Error(saved.code);
      return saved.homeId;
    }

    async function rows(actor = buyerId) {
      const listed = await listHomes(actor, searchId);
      if (!listed.ok) throw new Error(listed.code);
      return new Map<string, HomeListItem>(listed.homes.map((item) => [item.id, item]));
    }

    it("lists active voters in role order, then by name, for every member", async () => {
      const homeId = await save("https://example.com/voters");
      const quiet = await save("https://example.com/quiet");
      await setVote(realtorId, searchId, homeId, { vote: "maybe" });
      await setVote(familyId, searchId, homeId, { vote: "no" });
      await setVote(partnerId, searchId, homeId, { vote: "yes", note: "Big yard" });
      await setVote(buyerId, searchId, homeId, { vote: "yes" });

      const expected = [
        { userId: buyerId, name: "Bea", role: "buyer", vote: "yes" },
        { userId: partnerId, name: "Pat", role: "partner", vote: "yes" },
        { userId: familyId, name: "Gran", role: "family", vote: "no" },
        { userId: realtorId, name: "rae-rows", role: "realtor", vote: "maybe" },
      ];
      for (const actor of [buyerId, partnerId, familyId, realtorId]) {
        const listed = await rows(actor);
        expect(listed.get(homeId)?.voters).toEqual(expected);
        expect(listed.get(quiet)?.voters).toEqual([]);
      }
    });

    it("drops a removed member's vote from the voters", async () => {
      const homeId = await save("https://example.com/removed");
      await setVote(partnerId, searchId, homeId, { vote: "no" });
      await setVote(buyerId, searchId, homeId, { vote: "maybe" });
      expect(await removeMember(buyerId, searchId, partnerId)).toMatchObject({ ok: true });
      expect((await rows()).get(homeId)?.voters).toEqual([
        { userId: buyerId, name: "Bea", role: "buyer", vote: "maybe" },
      ]);
    });

    it("orders voters who share a role by name", async () => {
      const second = await insertUser("ann-rows@example.com");
      await getDb().update(user).set({ name: "Ann" }).where(eq(user.id, second.id));
      await getDb().insert(memberships).values({ searchId, userId: second.id, role: "family" });
      const homeId = await save("https://example.com/family-pair");
      await setVote(familyId, searchId, homeId, { vote: "yes" });
      await setVote(second.id, searchId, homeId, { vote: "no" });
      expect((await rows()).get(homeId)?.voters.map((voter) => voter.name)).toEqual(["Ann", "Gran"]);
    });

    // docs/specs/decision-room.md: the brief on screen scores every home, and until Save brief that
    // is the starter, on the list as on the home page.
    it("scores against the starter brief until the buyer saves one", async () => {
      const homeId = await save("https://example.com/no-brief", { ...fullFit, lotSqft: 100 });
      const before = (await rows()).get(homeId);
      expect(before?.fit).toEqual({ pass: 6, fail: 1, unknown: 0, total: 7 });
      expect(before?.missLabel).toBe("Lot is under 1 acre");

      expect(await saveBrief(buyerId, searchId, starterBrief)).toEqual({ ok: true });
      const after = (await rows()).get(homeId);
      expect(after?.fit).toEqual({ pass: 6, fail: 1, unknown: 0, total: 7 });
      expect(after?.missLabel).toBe("Lot is under 1 acre");
    });

    it("scores each home against the brief's rules and names the first miss", async () => {
      expect(await saveBrief(buyerId, searchId, mockupBrief)).toEqual({ ok: true });
      const fits = await save("https://example.com/fits", fullFit);
      const unknown = await save("https://example.com/unknown", { ...fullFit, traits: {} });
      const misses = await save("https://example.com/misses", { ...fullFit, priceCents: 70_000_000, lotSqft: 26_136 });
      const listed = await rows();

      expect(listed.get(fits)).toMatchObject({ fit: { pass: 7, fail: 0, unknown: 0, total: 7 }, missLabel: null });
      expect(listed.get(unknown)).toMatchObject({ fit: { pass: 6, fail: 0, unknown: 1, total: 7 }, missLabel: null });
      expect(listed.get(misses)).toMatchObject({
        fit: { pass: 5, fail: 2, unknown: 0, total: 7 },
        missLabel: "Price is over $600,000",
      });
      // The existing pile and labels still come from the same score.
      expect(listed.get(misses)?.pile).toBe("ruled");
      expect(listed.get(unknown)?.pile).toBe("check");
      expect(listed.get(fits)?.pile).toBe("worth");
    });

    it("has no fit when the saved brief has no required rules", async () => {
      expect(await saveBrief(buyerId, searchId, { ...blankBrief, bonusFenced: true })).toEqual({ ok: true });
      const homeId = await save("https://example.com/extras-only", fullFit);
      expect((await rows()).get(homeId)).toMatchObject({ fit: null, missLabel: null });
    });

    it("counts comments everyone can see, not deleted ones or household notes", async () => {
      const busy = await save("https://example.com/busy");
      const silent = await save("https://example.com/silent");
      await addComment(buyerId, searchId, busy, "Love the porch");
      await addComment(realtorId, searchId, busy, "Showing Saturday");
      const gone = await addComment(partnerId, searchId, busy, "Typo");
      if (!gone.ok) throw new Error(gone.code);
      expect(await deleteComment(partnerId, searchId, busy, gone.commentId)).toMatchObject({ ok: true });
      await addHouseholdNote(buyerId, searchId, busy, "Offer under ask");

      for (const actor of [buyerId, familyId, realtorId]) {
        const listed = await rows(actor);
        expect(listed.get(busy)?.commentCount).toBe(2);
        expect(listed.get(silent)?.commentCount).toBe(0);
      }
    });
  });
});
