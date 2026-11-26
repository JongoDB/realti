import { describe, expect, it } from "vitest";
import { z } from "zod";
import { apiFailureSchema, apiResponseSchema } from "../../lib/api/v1/common";
import {
  homeCardSchema, homeParamsSchema, homesListQuerySchema, homesListResponseSchema,
  homesParamsSchema, removeHomeResponseSchema, removeHomesRequestSchema,
  removeHomesResponseSchema, voteRequestSchema, voteResponseSchema,
} from "../../lib/api/v1/homes";

function card() {
  return {
    id: "home", city: "Boston", state: "MA", addressLine: "12 Fixture Street", zip: "02108",
    formattedAddress: "12 Fixture Street, Boston, MA 02108",
    priceCents: 25_000_000, beds: 3, baths: 2, sqft: 1800, lotSqft: null,
    status: "active", source: "zillow", canonicalUrl: "https://example.com/home", displayHost: "example.com",
    imageUrl: null, listingPhotoUrls: ["https://example.com/photo.jpg"], listingPhotoCount: 1,
    missingListingPhotos: false, uploadedPhotos: [], uploadedPhotoCount: 0, coverPhotoUrl: null,
    matchOverall: "pass", firstFailLabel: null, pile: "worth", fitLabel: "Worth a look",
    bonusLabel: null, briefFailLabel: null, briefFailLabels: [],
    tally: { yes: 1, maybe: 0, no: 0, unvoted: 0 }, myVote: "yes",
    voters: [{ userId: "buyer", name: "Pat", role: "buyer", vote: "yes" }],
    fit: { pass: 1, fail: 0, unknown: 0, total: 1 }, missLabel: null, commentCount: 0,
    waitingOnRealtor: false, canRemove: true, addedByUserId: "buyer", addedByName: "Pat",
    formerMember: false, createdAt: "2026-11-25T00:00:00Z", propertyType: "single_family",
    actions: [{ key: "open", href: "/s/search/homes/home" }, { key: "copy-address" }],
  };
}

function listResponse() {
  const viewer = { userId: "buyer", name: "Pat", role: "buyer" };
  return {
    ok: true,
    data: {
      searchId: "search", searchName: "Home", viewer,
      state: {
        q: "", view: "all", sort: "fit", group: "",
        filters: { myVote: "any", status: "any", propertyType: "any", site: "any", addedBy: "any", minBeds: "", minBaths: "", maxPrice: "", addedFrom: "", addedThrough: "" },
      },
      homes: [card()], groups: [], savers: [{ userId: "buyer", name: "Pat", formerMember: false }],
      counts: { all: 1, turn: 0, worth: 1, check: 0, ruled: 0 },
      briefActive: true, briefSaved: true, briefChips: ["3+ beds"], buyerName: "Pat",
      householdRail: { homeCount: 1, members: [{ ...viewer, toVote: 0 }] },
    },
  };
}

describe("docs/specs/native-apps.md · additive v1 responses", () => {
  it("accepts a new error code so an older app can show its generic error", () => {
    expect(apiFailureSchema.parse({ ok: false, code: "future_refusal" })).toEqual({ ok: false, code: "future_refusal" });
  });

  it("strips future success envelope and data fields while keeping known data", () => {
    const schema = apiResponseSchema(z.object({ count: z.number() }));
    expect(schema.parse({ ok: true, futureEnvelope: true, data: { count: 2, futureData: "added" } }))
      .toEqual({ ok: true, data: { count: 2 } });
  });

  it("strips future failure fields while preserving its code and validation field", () => {
    expect(apiFailureSchema.parse({ ok: false, code: "validation", field: "vote", futureField: true }))
      .toEqual({ ok: false, code: "validation", field: "vote" });
  });

  it("still rejects malformed known envelope and failure fields", () => {
    for (const value of [{ ok: false, code: 1 }, { ok: false }, { ok: false, code: "validation", field: 1 }]) {
      expect(apiFailureSchema.safeParse(value).success).toBe(false);
    }
    const schema = apiResponseSchema(z.object({ count: z.number() }));
    for (const value of [{ ok: "true", data: { count: 1 } }, { ok: true, data: { count: "1" } }, { ok: true }]) {
      expect(schema.safeParse(value).success).toBe(false);
    }
  });

  it("drops future actions and keeps known actions in order with only their known fields", () => {
    const home = card();
    const parsed = homeCardSchema.parse({
      ...home,
      actions: [home.actions[0], { key: "future-action", futurePayload: 1 }, { key: "copy-address", futureField: true }],
    });
    expect(parsed.actions).toEqual([{ key: "open", href: "/s/search/homes/home" }, { key: "copy-address" }]);
    expect(parsed.id).toBe("home");
  });

  it("accepts a future listing source without discarding the card", () => {
    expect(homeCardSchema.parse({ ...card(), source: "future-source" }).source).toBe("future-source");
  });

  it.each(["view", "sort"] as const)("accepts a future list %s value", key => {
    const response = listResponse();
    response.data.state[key] = "future-value";
    const parsed = homesListResponseSchema.parse(response);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.state[key]).toBe("future-value");
    expect(parsed.data.homes[0].id).toBe("home");
  });

  it.each(["pile", "matchOverall", "myVote"] as const)("accepts a future card %s value", key => {
    expect(homeCardSchema.parse({ ...card(), [key]: "future-value" })[key]).toBe("future-value");
  });

  it("accepts future roles and voter values across viewer, voters and household rail", () => {
    const response = listResponse();
    response.data.viewer.role = "future-role";
    response.data.householdRail.members[0].role = "future-role";
    response.data.homes[0].voters[0] = { userId: "buyer", name: "Pat", role: "future-role", vote: "future-vote" };
    const parsed = homesListResponseSchema.parse(response);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.viewer.role).toBe("future-role");
    expect(parsed.data.householdRail.members[0].role).toBe("future-role");
    expect(parsed.data.homes[0].voters[0]).toEqual({ userId: "buyer", name: "Pat", role: "future-role", vote: "future-vote" });
  });

  it("accepts a longer photo response array", () => {
    const photos = Array.from({ length: 13 }, (_, index) => `https://example.com/photo-${index}.jpg`);
    expect(homeCardSchema.parse({ ...card(), listingPhotoUrls: photos, listingPhotoCount: 13 }).listingPhotoUrls).toEqual(photos);
  });

  it("strips future fields from vote and removal success data", () => {
    expect(voteResponseSchema.parse({ ok: true, data: { futureResult: true } })).toEqual({ ok: true, data: {} });
    expect(removeHomeResponseSchema.parse({ ok: true, data: { homeId: "home", futureResult: true } }))
      .toEqual({ ok: true, data: { homeId: "home" } });
    expect(removeHomesResponseSchema.parse({ ok: true, data: { removed: ["home"], kept: [], missing: [], futureResult: true } }))
      .toEqual({ ok: true, data: { removed: ["home"], kept: [], missing: [] } });
  });

  it("keeps the server-formatted copy address and rejects its absence or wrong type", () => {
    const home = card();
    expect(homeCardSchema.parse(home).formattedAddress).toBe("12 Fixture Street, Boston, MA 02108");
    const { formattedAddress, ...withoutAddress } = home;
    expect(formattedAddress).toBeTypeOf("string");
    expect(homeCardSchema.safeParse(withoutAddress).success).toBe(false);
    expect(homeCardSchema.safeParse({ ...home, formattedAddress: 1 }).success).toBe(false);
  });

  it("still rejects malformed known cards, actions, photo arrays and counts", () => {
    for (const patch of [{ beds: "3" }, { source: 1 }, { listingPhotoUrls: [1] }, { actions: [{ key: "open", href: 1 }] }, { actions: [null] }, { actions: [{}] }, { tally: { yes: -1, maybe: 0, no: 0, unvoted: 0 } }]) {
      expect(homeCardSchema.safeParse({ ...card(), ...patch }).success).toBe(false);
    }
    const response = listResponse();
    expect(homesListResponseSchema.safeParse({ ...response, data: { ...response.data, counts: { ...response.data.counts, all: "1" } } }).success).toBe(false);
  });
});

describe("docs/specs/native-apps.md · strict mutation requests", () => {
  it("accepts the exact vote enum and optional 99c note, rejecting extra fields", () => {
    expect(voteRequestSchema.parse({ vote: "yes" })).toEqual({ vote: "yes" });
    expect(voteRequestSchema.parse({ vote: "yes", note: "no" })).toEqual({ vote: "yes", note: "no" });
    expect(voteRequestSchema.parse({ vote: "yes", note: null })).toEqual({ vote: "yes", note: null });
    for (const request of [{ vote: "future-vote" }, { vote: "yes", note: 1 }, { vote: "yes", extra: true }]) {
      expect(voteRequestSchema.safeParse(request).success).toBe(false);
    }
  });

  it("rejects extra path fields while leaving UUID validation to the commands", () => {
    expect(homesParamsSchema.parse({ searchId: "bad" })).toEqual({ searchId: "bad" });
    expect(homeParamsSchema.parse({ searchId: "bad", homeId: "bad" })).toEqual({ searchId: "bad", homeId: "bad" });
    expect(homesParamsSchema.safeParse({ searchId: "search", extra: true }).success).toBe(false);
    expect(homeParamsSchema.safeParse({ searchId: "search", homeId: "home", extra: true }).success).toBe(false);
  });

  it("caps raw bulk IDs at 500 without applying the command's unique-ID cap", () => {
    expect(removeHomesRequestSchema.parse({ homeIds: Array(500).fill("bad") }).homeIds).toHaveLength(500);
    expect(removeHomesRequestSchema.parse({ homeIds: Array(201).fill("home") }).homeIds).toHaveLength(201);
    expect(removeHomesRequestSchema.safeParse({ homeIds: Array(501).fill("home") }).success).toBe(false);
    expect(removeHomesRequestSchema.safeParse({ homeIds: ["home"], extra: true }).success).toBe(false);
    expect(removeHomesRequestSchema.safeParse({ homeIds: [1] }).success).toBe(false);
  });

  it("leaves GET query values and unknown keys for the forgiving list-state parser", () => {
    const query = { sort: "future-sort", view: "future-view", futureQuery: ["one", "two"] };
    expect(homesListQuerySchema.parse(query)).toEqual(query);
  });
});
