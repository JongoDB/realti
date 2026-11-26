import { beforeEach, describe, expect, it, vi } from "vitest";
import { previewListingAction, saveHomeAction, updateHomeAction } from "../../app/s/[searchId]/homes/actions";
import { saveHome, updateHome } from "../../lib/homes/commands";
import { listingReceiptFields } from "../../lib/homes/listing-receipt";
import { parseListingUrl } from "../../lib/listings/parse-url";
import { readForMember } from "../../lib/listings/read-for-member";

vi.mock("../../lib/auth", () => ({ getSession: async () => ({ user: { id: "actor" } }) }));
vi.mock("../../lib/authz", () => ({ requireMember: async () => ({ ok: true, userId: "actor" }) }));
vi.mock("../../lib/homes/commands", async original => ({
  ...await original<typeof import("../../lib/homes/commands")>(),
  saveHome: vi.fn(), updateHome: vi.fn(),
}));
vi.mock("../../lib/listings/read-for-member", async original => ({
  ...await original<typeof import("../../lib/listings/read-for-member")>(), readForMember: vi.fn(),
}));
const searchId = "11111111-1111-4111-8111-111111111111";
const homeId = "22222222-2222-4222-8222-222222222222";
const url = "https://www.zillow.com/homedetails/1-Main-St-Austin-TX-78701/1_zpid/";
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ searchId, homeId, ...fields })) data.set(key, value);
  return data;
}
describe("docs/specs/ci-hardening.md · RLT-32 action patch intent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(saveHome).mockResolvedValue({ ok: true, homeId });
    vi.mocked(updateHome).mockResolvedValue({ ok: true, homeId });
  });
  it("passes only posted scalars and trait keys, preserving false, zero and explicit blank clears", async () => {
    expect(await updateHomeAction(null, form({ beds: "0", garage: "false", city: "", stories: "", fenced: "false", garageStalls: "0", hvac: "" }))).toEqual({ ok: true, homeId });
    expect(vi.mocked(updateHome).mock.calls[0]?.[3]).toEqual({ beds: 0, garage: false, city: null, traits: { stories: null, fenced: false, garageStalls: 0, hvac: null } });
  });
  it("an empty patch preserves every unposted fact", async () => {
    await updateHomeAction(null, form({}));
    expect(vi.mocked(updateHome).mock.calls[0]?.[3]).toEqual({});
  });
  it("keeps a validation failure out of the writer", async () => {
    expect(await updateHomeAction(null, form({ beds: "bad", fenced: "false" }))).toEqual({ ok: false, code: "validation", field: "beds" });
    expect(updateHome).not.toHaveBeenCalled();
  });
  it("forwards receipts and safely parsed revised fields to both writers without reading again", async () => {
    const fields = { readReceipt: "signed-receipt", revisedFields: JSON.stringify(["priceCents", "traits.fenced"]), price: "0" };
    await saveHomeAction(null, form({ url, ...fields }));
    await updateHomeAction(null, form(fields));
    expect(vi.mocked(saveHome).mock.calls[0]?.[2]).toMatchObject({ readReceipt: "signed-receipt", revisedFields: ["priceCents", "traits.fenced"], facts: { priceCents: 0 } });
    expect(vi.mocked(updateHome).mock.calls[0]?.[4]).toEqual({ readReceipt: "signed-receipt", revisedFields: ["priceCents", "traits.fenced"] });
    expect(readForMember).not.toHaveBeenCalled();
  });
  it("forwards a JSON receipt array to both writers without another listing attempt", async () => {
    const receipts = ["beds-proof", "baths-proof"];
    const fields = { readReceipt: JSON.stringify(receipts), revisedFields: "[]", beds: "3", baths: "2" };
    await saveHomeAction(null, form({ url, ...fields }));
    await updateHomeAction(null, form(fields));
    expect(vi.mocked(saveHome).mock.calls[0]?.[2].readReceipt).toEqual(receipts);
    expect(vi.mocked(updateHome).mock.calls[0]?.[4]?.readReceipt).toEqual(receipts);
    expect(readForMember).not.toHaveBeenCalled();
  });
  it("issues only server-parsed postal proof for a supported URL when the page mismatches", async () => {
    vi.mocked(readForMember).mockResolvedValue({ ok: true, fetched: false, message: "The listing site did not return the page." } as never);
    const result = await previewListingAction(searchId, url);
    expect(result).toMatchObject({ ok: true, fetched: false, readReceipt: expect.any(String) });
    if (!result.ok || !("readReceipt" in result)) throw new Error("missing postal receipt");
    const parsed = parseListingUrl(url); if (!parsed.ok) throw new Error("fixture URL");
    const submitted = { addressLine: "1 Main St", city: "Austin", state: "TX", zip: "78701", beds: 99, priceCents: 123 };
    expect(listingReceiptFields(result.readReceipt, { actorId: "actor", searchId, canonicalUrl: parsed.canonicalUrl }, submitted, [], process.env.AUTH_SECRET!))
      .toEqual(new Set(["addressLine", "city", "state", "zip"]));
    expect(result).not.toHaveProperty("facts");
    expect(readForMember).toHaveBeenCalledTimes(1);
    await saveHomeAction(null, form({ url, readReceipt: String(result.readReceipt), addressLine: "1 Main St", city: "Austin", state: "TX", zip: "78701" }));
    expect(vi.mocked(saveHome).mock.calls[0]?.[2].readReceipt).toBe(result.readReceipt);
    expect(readForMember).toHaveBeenCalledTimes(1);
  });
  it("never issues postal fallback proof for an unknown-host link", async () => {
    vi.mocked(readForMember).mockResolvedValue({ ok: true, fetched: false, message: "This link stays a link." } as never);
    expect(await previewListingAction(searchId, "https://example.com/1-Main-St-Austin-TX-78701")).not.toHaveProperty("readReceipt");
  });
  it("malformed revised fields cannot crash a manual save", async () => {
    await updateHomeAction(null, form({ city: "Austin", revisedFields: "[broken" }));
    expect(vi.mocked(updateHome).mock.calls[0]?.[3]).toEqual({ city: "Austin" });
  });
  it("issues a signed receipt from a normalized authorized preview", async () => {
    vi.mocked(readForMember).mockResolvedValue({ ok: true, fetched: true, matched: true, facts: { addressLine: " 1 Main St ", beds: 3 }, traits: { fenced: false }, uncertain: [], missing: [], imageUrl: null, photoUrls: [] } as never);
    const result = await previewListingAction(searchId, url);
    expect(result).toMatchObject({ ok: true, readReceipt: expect.any(String) });
    if (!result.ok || !("readReceipt" in result)) throw new Error("missing preview receipt");
    const parsed = parseListingUrl(url);
    if (!parsed.ok) throw new Error("fixture URL");
    expect(listingReceiptFields(result.readReceipt, { actorId: "actor", searchId, canonicalUrl: parsed.canonicalUrl },
      { addressLine: "1 Main St", beds: 3, traits: { fenced: false } }, [], process.env.AUTH_SECRET!))
      .toEqual(new Set(["addressLine", "beds", "traits.fenced"]));
    expect(readForMember).toHaveBeenCalledTimes(1);
  });
});
