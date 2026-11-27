import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFixture } from "./fixtures";
import { apiRoute } from "../../lib/api/v1/transport";
import { normalizeRoute } from "../../lib/observability/routes";

describe("docs/specs/native-apps.md", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("names Add home control routes before generic home-ID routes without leaking queries", () => {
    for (const suffix of ["new", "preview", "import"]) {
      expect(normalizeRoute(`https://example.com/api/v1/searches/${crypto.randomUUID()}/homes/${suffix}?secret=CANARY`))
        .toBe(`/api/v1/searches/[searchId]/homes/${suffix}`);
    }
  });

  it("preserves strict typed facts while delegating untrusted proof and gallery values", async () => {
    const path = "../../lib/api/v1/add-home";
    const schemas = await import(path).catch(() => ({})) as Record<string, { safeParse: (input: unknown) => { success: boolean } }>;
    expect(schemas.addHomeSaveRequestSchema, "99e supplies client-importable strict Save controls").toBeDefined();
    const save = schemas.addHomeSaveRequestSchema;
    const valid = { url: "https://example.com/one", facts: { beds: 3, priceCents: 12345, traits: { jurisdiction: "outside_city" } } };
    for (const proof of [undefined, null, "bad", [], [123], { forged: true }]) expect(save.safeParse({ ...valid, readReceipt: proof, revisedFields: proof, photoUrls: proof, imageUrl: proof }).success).toBe(true);
    for (const invalid of [{ ...valid, actorId: "forged" }, { ...valid, facts: { source: "zillow" } }, { ...valid, facts: { traits: { actor: "forged" } } }, { ...valid, facts: { beds: "3" } }]) expect(save.safeParse(invalid).success).toBe(false);
  });

  it("adds duplicate navigation only to the save-specific transport opt-in", async () => {
    const f = await apiFixture();
    const failure = { ok: false as const, code: "duplicate_home" as const, homeId: f.homeId, href: `/s/${f.searchId}/homes/${f.homeId}` };
    const ordinary = await apiRoute(f.request("buyer", ""), () => failure);
    expect(await ordinary.json()).toEqual({ ok: false, code: "duplicate_home" });
    const response = await apiRoute(f.request("buyer", ""), () => failure, { duplicateHome: true });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(failure);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    const path = "../../lib/api/v1/add-home";
    const schema = (await import(path)).addHomeSaveResponseSchema;
    expect(schema.safeParse(failure).success).toBe(true);
    expect(schema.safeParse({ ok: false, code: "duplicate_home" }).success).toBe(false);
  });

  it("never emits malformed duplicate metadata or metadata for another failure", async () => {
    const f = await apiFixture();
    for (const href of ["https://evil.example/path", `/s/${f.searchId}/homes/${crypto.randomUUID()}`, `/s/${f.searchId}/homes/${f.homeId}?secret=private`]) {
      const response = await apiRoute(f.request("buyer", ""), () => ({ ok: false, code: "duplicate_home", homeId: f.homeId, href }), { duplicateHome: true });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ ok: false, code: "server_error" });
    }
    const response = await apiRoute(f.request("buyer", ""), () => ({ ok: false, code: "validation", homeId: f.homeId, href: "/private" }), { duplicateHome: true });
    expect(await response.json()).toEqual({ ok: false, code: "validation" });
  });
});
