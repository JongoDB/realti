import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { HomeFactsInput } from "../../lib/homes/commands";

const binding = { actorId: "synthetic-actor", searchId: "synthetic-search", canonicalUrl: "https://www.zillow.com/homedetails/123_zpid/" };
const secret = "synthetic-receipt-secret";
const now = Date.UTC(2026, 10, 25, 12);
const day = 24 * 60 * 60 * 1000;
const facts: HomeFactsInput = {
  addressLine: "12 Receipt Canary Lane", city: "Fixture", state: "PA", zip: "19101",
  priceCents: 30_000_000, beds: 3, baths: 2.5, sqft: 1800, lotSqft: 43560,
  hoaMonthlyCents: 0, taxAnnualCents: 240_000, yearBuilt: 2000, daysOnMarket: 0,
  propertyType: "single_family", status: "active", parkingSpaces: 0, garage: false,
  summary: "Synthetic receipt fact canary",
  traits: { stories: 1, garageStalls: 0, fenced: false, hvac: "forced_air" },
};

// Dynamic loading keeps a missing implementation a named test failure during red.
const api = () => import("../../lib/homes/listing-receipt");

describe("docs/specs/ci-hardening.md · RLT-32 signed listing receipts", () => {
  it("authorizes normalized scalar and trait facts, including false and zero", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    expect(typeof receipt).toBe("string");
    expect(listingReceiptFields(receipt, binding, structuredClone(facts), [], secret, now)).toEqual(new Set([
      ...Object.keys(facts).filter(key => key !== "traits"),
      ...Object.keys(facts.traits!).map(key => `traits.${key}`),
    ]));
  });

  it("labels only matching submitted values and never missing, cleared or invented fields", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    const submitted: HomeFactsInput = {
      priceCents: 31_000_000, city: "Fixture", garage: false, beds: null,
      traits: { stories: 2, fenced: false, garageStalls: null, appliances: true },
    };
    expect(listingReceiptFields(receipt, binding, submitted, [], secret, now)).toEqual(new Set(["city", "garage", "traits.fenced"]));
  });

  it("a revised field stays user origin even after its value is restored", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    const fields = listingReceiptFields(receipt, binding, facts, ["priceCents", "traits.fenced"], secret, now);
    expect(fields.has("priceCents")).toBe(false);
    expect(fields.has("traits.fenced")).toBe(false);
    expect(fields.has("traits.stories")).toBe(true);
  });

  it.each(["actorId", "searchId", "canonicalUrl"] as const)("rejects replay with different %s binding", async key => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    expect(listingReceiptFields(receipt, { ...binding, [key]: `${binding[key]}-changed` }, facts, [], secret, now)).toEqual(new Set());
  });

  it("expires at exactly 24 hours and refuses receipts issued in the future", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    expect(listingReceiptFields(receipt, binding, facts, [], secret, now + day - 1).size).toBeGreaterThan(0);
    expect(listingReceiptFields(receipt, binding, facts, [], secret, now + day)).toEqual(new Set());
    expect(listingReceiptFields(receipt, binding, facts, [], secret, now - 1)).toEqual(new Set());
  });

  it("signature binds facts, issue/expiry times, version and all bindings", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    const [payload, signature] = receipt.split(".");
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    for (const [key, value] of Object.entries(decoded)) {
      const tampered = { ...decoded, [key]: typeof value === "number" ? value + 1 : "tampered" };
      const token = `${Buffer.from(JSON.stringify(tampered)).toString("base64url")}.${signature}`;
      expect(listingReceiptFields(token, binding, facts, [], secret, now)).toEqual(new Set());
    }
  });

  it("rejects a different secret and HMACs without the receipt domain", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    expect(listingReceiptFields(receipt, binding, facts, [], "other-secret", now)).toEqual(new Set());
    const [payload] = receipt.split(".");
    const rawHmac = createHmac("sha256", secret).update(payload).digest("base64url");
    expect(listingReceiptFields(`${payload}.${rawHmac}`, binding, facts, [], secret, now)).toEqual(new Set());
  });

  it.each([undefined, null, {}, [], 42, "", "a.b", "a.b.c", "x".repeat(100_000)])("fails closed for malformed or missing receipt (%#)", async receipt => {
    const { listingReceiptFields } = await api();
    expect(listingReceiptFields(receipt, binding, facts, [], secret, now)).toEqual(new Set());
  });

  it("excludes null, blank, unknown, inherited and metadata fields", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const input = Object.assign(Object.create({ beds: 3 }), {
      city: null, summary: "", garage: false, source: "listing", source_url: "https://canary.invalid",
      invented: true, traits: { fenced: false, stories: null, invented: true },
    }) as HomeFactsInput;
    const receipt = issueListingReceipt({ ...binding, facts: input }, secret, now);
    expect(listingReceiptFields(receipt, binding, input, undefined, secret, now)).toEqual(new Set(["garage", "traits.fenced"]));
  });

  it.each([null, "priceCents", { priceCents: true }, [123]])("fails closed for malformed revised-field state (%#)", async revised => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
    expect(listingReceiptFields(receipt, binding, facts, revised, secret, now)).toEqual(new Set());
  });

  it("snapshots values and uses the current clock when no clock is supplied", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now);
      const { issueListingReceipt, listingReceiptFields } = await api();
      const input = structuredClone(facts);
      const receipt = issueListingReceipt({ ...binding, facts: input }, secret);
      input.traits!.stories = 2;
      expect(listingReceiptFields(receipt, binding, facts, [], secret).has("traits.stories")).toBe(true);
      vi.setSystemTime(now + day);
      expect(listingReceiptFields(receipt, binding, facts, [], secret)).toEqual(new Set());
    } finally { vi.useRealTimers(); }
  });

  it("never logs receipt, facts or secret on either success or refusal", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map(method => vi.spyOn(console, method).mockImplementation(() => {}));
    try {
      const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
      listingReceiptFields(receipt, binding, facts, [], secret, now);
      listingReceiptFields(`${receipt}tampered`, binding, facts, [], secret, now);
      listingReceiptFields(receipt, binding, facts, [], secret, now + day);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally { for (const spy of spies) spy.mockRestore(); }
  });

  it("retains proof from two disjoint reads for both scalar and trait fields", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const firstFacts: HomeFactsInput = { priceCents: 30_000_000, garage: false, traits: { stories: 1 } };
    const secondFacts: HomeFactsInput = { city: "Fixture", hoaMonthlyCents: 0, traits: { fenced: false } };
    const first = issueListingReceipt({ ...binding, facts: firstFacts }, secret, now);
    const second = issueListingReceipt({ ...binding, facts: secondFacts }, secret, now + 1);
    const current = { ...firstFacts, ...secondFacts, traits: { ...firstFacts.traits, ...secondFacts.traits } };
    expect(listingReceiptFields([first, second], binding, current, [], secret, now + 1)).toEqual(
      new Set(["priceCents", "garage", "traits.stories", "city", "hoaMonthlyCents", "traits.fenced"]),
    );
    expect(listingReceiptFields([second, first], binding, current, [], secret, now + 1)).toEqual(
      listingReceiptFields([first, second], binding, current, [], secret, now + 1),
    );
  });

  it("unions only values equal to the current facts across older and newer reads", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const first = issueListingReceipt({ ...binding, facts: { priceCents: 100, beds: 3, traits: { stories: 1, fenced: false } } }, secret, now);
    const second = issueListingReceipt({ ...binding, facts: { priceCents: 200, beds: 4, traits: { stories: 2, fenced: true } } }, secret, now + 1);
    const current = { priceCents: 200, beds: 5, traits: { stories: 2, fenced: false } };
    expect(listingReceiptFields([first, second], binding, current, [], secret, now + 1)).toEqual(
      new Set(["priceCents", "traits.stories", "traits.fenced"]),
    );
    expect(listingReceiptFields([first, second], binding, current, ["priceCents", "traits.fenced"], secret, now + 1)).toEqual(
      new Set(["traits.stories"]),
    );
  });

  it("foreign, expired, future, malformed and bad-signature siblings grant no fields", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const valid = issueListingReceipt({ ...binding, facts: { city: "Fixture" } }, secret, now);
    const invalidFacts = { beds: 3, traits: { fenced: false } };
    const tokens = [
      valid,
      ...(["actorId", "searchId", "canonicalUrl"] as const).map(key => issueListingReceipt({
        ...binding, [key]: `${binding[key]}-foreign`, facts: invalidFacts,
      }, secret, now)),
      issueListingReceipt({ ...binding, facts: invalidFacts }, secret, now - day),
      issueListingReceipt({ ...binding, facts: invalidFacts }, secret, now + 1),
      issueListingReceipt({ ...binding, facts: invalidFacts }, "foreign-secret", now),
      "malformed-token", `${valid}tampered`,
    ];
    expect(listingReceiptFields(tokens, binding, { city: "Fixture", ...invalidFacts }, [], secret, now)).toEqual(new Set(["city"]));
    expect(listingReceiptFields(tokens.slice(1), binding, { city: "Fixture", ...invalidFacts }, [], secret, now)).toEqual(new Set());
  });

  it("accepts up to 32 distinct receipts and rejects 33 without partial grants", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const tokens = Array.from({ length: 33 }, (_, index) => issueListingReceipt({ ...binding, facts: { city: "Fixture" } }, secret, now - index));
    expect(new Set(tokens).size).toBe(33);
    expect(listingReceiptFields(tokens.slice(0, 32), binding, { city: "Fixture" }, [], secret, now)).toEqual(new Set(["city"]));
    expect(listingReceiptFields(tokens, binding, { city: "Fixture" }, [], secret, now)).toEqual(new Set());
  });

  it("deduplicates proof while bounding raw arrays to 32 entries including duplicates", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const token = issueListingReceipt({ ...binding, facts: { city: "Fixture" } }, secret, now);
    expect(listingReceiptFields(Array(32).fill(token), binding, { city: "Fixture" }, [], secret, now)).toEqual(new Set(["city"]));
    expect(listingReceiptFields(Array(33).fill(token), binding, { city: "Fixture" }, [], secret, now)).toEqual(new Set());
    expect(listingReceiptFields([token], binding, { city: "Fixture" }, [], secret, now)).toEqual(
      listingReceiptFields(token, binding, { city: "Fixture" }, [], secret, now),
    );
  });

  it.each([null, undefined, 1, {}, [], ["nested"], true])("malformed array entries invalidate all sibling proof (%#)", async malformed => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const token = issueListingReceipt({ ...binding, facts: { city: "Fixture" } }, secret, now);
    expect(listingReceiptFields([token, malformed], binding, { city: "Fixture" }, [], secret, now)).toEqual(new Set());
  });

  it("sparse receipt arrays fail closed", async () => {
    const { issueListingReceipt, listingReceiptFields } = await api();
    const token = issueListingReceipt({ ...binding, facts: { city: "Fixture" } }, secret, now);
    const tokens = [token, token];
    delete tokens[1];
    expect(listingReceiptFields(tokens, binding, { city: "Fixture" }, [], secret, now)).toEqual(new Set());
  });
});
