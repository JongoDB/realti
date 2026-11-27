import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as authz from "../../lib/authz";
import { e2eListingFetch, e2eListings } from "../../app/s/[searchId]/homes/e2e-listing-fetch";
import * as listingTransports from "../../lib/api/v1/add-home-transports";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { minAppBuild, nativeApi } from "../../lib/version";
import {
  addHomeContextResponseSchema, addHomeImportRequestSchema, addHomeImportResponseSchema,
  addHomeParamsSchema, addHomePreviewRequestSchema, addHomePreviewResponseSchema,
  addHomeSaveRequestSchema, addHomeSaveResponseSchema,
} from "../../lib/api/v1/add-home";
import { importHomes } from "../../lib/homes/import-list";
import { homes, requestLimitEvents, searches, user } from "../../lib/db/schema";
import { apiFixture, type ApiRole } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;
type Endpoint = { name: string; method: string; suffix: string; handler: Handler; maxDuration?: number };
async function endpoints(): Promise<Endpoint[]> {
  const base = "../../app/api/v1/searches/[searchId]/homes/";
  return Promise.all([
    ["context", "new/route", "GET", "/new"], ["preview", "preview/route", "POST", "/preview"],
    ["save", "route", "POST", ""], ["import", "import/route", "POST", "/import"],
  ].map(async ([name, path, method, suffix]) => {
    const route = await import(base + path);
    expect(route[method], `${name} actual export`).toBeTypeOf("function");
    return { name, method, suffix, handler: route[method] as Handler, maxDuration: route.maxDuration };
  }));
}
function context(f: Fixture, searchId = f.searchId) { return { params: Promise.resolve({ searchId }) }; }
function request(f: Fixture, endpoint: Endpoint, role: ApiRole = "buyer", body?: string, headers: Record<string, string> = {}, query = "") {
  const input = new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes${endpoint.suffix}${query}`, {
    method: endpoint.method, headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }), ...headers },
  });
  return nextNodeRequest(input, body === undefined ? [] : [new TextEncoder().encode(body)]);
}
function payload(endpoint: Endpoint) {
  if (endpoint.name === "import") return { links: "https://example.com/contract-import-✨" };
  if (endpoint.name === "save") return { url: "https://example.com/contract-save", facts: { summary: "Public café ✨" } };
  return { url: "https://example.com/contract-preview-✨" };
}
function child(source: string) {
  const childEnv: NodeJS.ProcessEnv = { ...localNodeEnv() };
  Reflect.deleteProperty(childEnv, "NODE_ENV"); Reflect.deleteProperty(childEnv, "NODE_OPTIONS");
  return promisify(execFile)(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", source], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), env: childEnv, encoding: "utf8",
  });
}
function boundaryProbe(name: string, removeOwnGuard: boolean) {
  return `
    const Module = require("node:module");
    const { readFileSync } = require("node:fs");
    const { resolve, sep } = require("node:path");
    const { transformSync } = require("esbuild");
    const root = resolve(".") + sep;
    const target = resolve(${JSON.stringify(`lib/api/v1/${name}.ts`)});
    for (const extension of [".ts", ".tsx"]) {
      const original = Module._extensions[extension];
      Module._extensions[extension] = (loaded, filename) => {
        if (!filename.startsWith(root) || filename.includes(sep + "node_modules" + sep)
          || (!${removeOwnGuard} && filename === target)) return original(loaded, filename);
        const source = readFileSync(filename, "utf8").replace(/import\\s+["']server-only["'];?/g, "");
        loaded._compile(transformSync(source, { loader: extension === ".tsx" ? "tsx" : "ts", format: "cjs" }).code, filename);
      };
    }
    require(target);
    console.log("unguarded Add home module imported");
  `;
}

describe("docs/specs/native-apps.md · RLT-178 Add home API contract", () => {

  it("a bad nested trait reports its full field name", async () => {
    const f = await apiFixture(), save = (await endpoints()).find(endpoint => endpoint.name === "save")!;
    for (const key of ["hvac", "hoa"]) {
      const response = await save.handler(request(f, save, "buyer", JSON.stringify({ url: "https://example.com/invalid-trait", facts: { traits: { [key]: 42 } } })), context(f));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "validation", field: `traits.${key}` });
    }
  });

  it("selects the first issue with a path across preview save and import", async () => {
    const f = await apiFixture(), api = await endpoints();
    for (const endpoint of api.filter(endpoint => endpoint.method === "POST")) {
      const input = endpoint.name === "import" ? { actor: "PRIVATE", links: 1 }
        : endpoint.name === "save" ? { actor: "PRIVATE", url: "https://example.com/invalid", facts: { traits: { hoa: 1, hvac: 2 } } }
        : { actor: "PRIVATE", url: 1 };
      const response = await endpoint.handler(request(f, endpoint, "buyer", JSON.stringify(input)), context(f));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "validation", field: endpoint.name === "import" ? "links" : endpoint.name === "save" ? "traits.hvac" : "url" });
      const unknownOnly = await endpoint.handler(request(f, endpoint, "buyer", JSON.stringify({ ...payload(endpoint), actor: "PRIVATE" })), context(f));
      expect(await unknownOnly.json()).toEqual({ ok: false, code: "validation" });
    }
  });

  it("returns not_found for malformed route parameters before reading control bodies", async () => {
    const f = await apiFixture();
    for (const endpoint of await endpoints()) {
      for (const target of [{}, { searchId: 42 }, { searchId: f.searchId, actor: "PRIVATE" }, { searchId: "not-a-uuid" }]) {
        const req = request(f, endpoint, "buyer", endpoint.method === "POST" ? "PRIVATE_UNREAD_BODY" : undefined);
        const response = await endpoint.handler(req, { params: Promise.resolve(target as { searchId: string }) });
        expect(response.status, endpoint.name).toBe(404);
        expect(await response.json()).toEqual({ ok: false, code: "not_found" });
        expect(req.bodyUsed).toBe(false);
      }
    }
  });

  it("keeps only boundary admission and the final preview recheck", async () => {
    const f = await apiFixture(), endpoint = (await endpoints()).find(item => item.name === "preview")!;
    const membership = vi.spyOn(authz, "requireMember");
    const response = await endpoint.handler(request(f, endpoint, "buyer", JSON.stringify({ url: "https://example.com/no-read" })), context(f));
    expect(response.status).toBe(200);
    expect(membership).toHaveBeenCalledTimes(2);
    for (const call of membership.mock.calls) expect(call.slice(0, 2)).toEqual([f.actors.buyer.userId, f.searchId]);
  });

  it("keeps boundary admission and command-owned import checks without a middle lookup", async () => {
    const f = await apiFixture(), endpoint = (await endpoints()).find(item => item.name === "import")!;
    const membership = vi.spyOn(authz, "requireMember");
    const response = await endpoint.handler(request(f, endpoint, "buyer", JSON.stringify({ links: "https://example.com/fixture" })), context(f));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, data: { added: 0, already: 1 } });
    expect(membership).toHaveBeenCalledTimes(2);
  });

  it("uses the admitted stored search ID for links and preview receipt bindings", async () => {
    const f = await apiFixture(), upper = { ...f, searchId: f.searchId.toUpperCase() }, api = await endpoints();
    vi.stubEnv("LISTING_PROVENANCE_ENABLED", "true");
    vi.spyOn(listingTransports, "listingFetch").mockResolvedValue(e2eListingFetch);
    const ctx = api.find(item => item.name === "context")!;
    const contextResponse = await ctx.handler(request(upper, ctx), context(upper));
    expect(await contextResponse.json()).toMatchObject({ ok: true, data: { searchId: f.searchId, closeHref: `/s/${f.searchId}` } });
    const preview = api.find(item => item.name === "preview")!;
    const shown = await preview.handler(request(upper, preview, "buyer", JSON.stringify({ url: e2eListings.read })), context(upper));
    const shownRaw = await shown.json();
    expect(shown.status).toBe(200);
    const signed = JSON.parse(Buffer.from(shownRaw.data.readReceipt.split(".")[0], "base64url").toString());
    expect(signed.searchId).toBe(f.searchId);
    const save = api.find(item => item.name === "save")!;
    const created = await save.handler(request(upper, save, "buyer", JSON.stringify({ url: e2eListings.read, facts: { ...shownRaw.data.facts, traits: shownRaw.data.traits }, readReceipt: shownRaw.data.readReceipt })), context(upper));
    const saved = await created.json(); expect(created.status).toBe(200);
    expect(saved.data.href).toBe(`/s/${f.searchId}/homes/${saved.data.homeId}`);
    const [stored] = await f.db.select().from(homes).where(eq(homes.id, saved.data.homeId));
    expect(stored.fieldProvenance.price_cents).toBe("listing");
    const duplicate = await save.handler(request(upper, save, "buyer", JSON.stringify({ url: e2eListings.read })), context(upper));
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toEqual({ ok: false, code: "duplicate_home", homeId: saved.data.homeId, href: saved.data.href });
    const importer = api.find(item => item.name === "import")!;
    const imported = await importer.handler(request(upper, importer, "buyer", JSON.stringify({ links: e2eListings.read })), context(upper));
    const raw = await imported.json(); expect(imported.status).toBe(200);
    expect(raw.data.href).toBe(`/s/${f.searchId}?list=${encodeURIComponent(raw.data.copy)}`);
  });


  afterEach(() => {
    vi.restoreAllMocks(); vi.unstubAllEnvs();
    vi.mocked(after).mockClear(); vi.mocked(revalidatePath).mockClear();
  });
  it("raises nativeApi from 5 to 6 without changing minAppBuild", () => {
    expect(nativeApi).toBe(6);
    expect(minAppBuild).toBe(0);
  });

  it("validates the real import command's boolean unread aggregate without changing its type", async () => {
    const f = await apiFixture();
    const result = await importHomes(f.actors.buyer.userId, f.searchId, "https://example.com/contract-import");
    expect(result).toMatchObject({ ok: true, added: 1, unread: false });
    if (!result.ok) throw new Error(result.code);
    const raw = { ok: true, data: { added: result.added, already: result.already, fromLink: result.fromLink,
      unread: result.unread, skipped: result.skipped, copy: result.copy,
      href: `/s/${f.searchId}?list=${encodeURIComponent(result.copy)}` } };
    expect(addHomeImportResponseSchema.parse(raw)).toEqual(raw);
  });

  it("keeps request schemas strict at every typed level without coercing or adding raw length limits", () => {
    expect(addHomeParamsSchema.parse({ searchId: "invalid-domain-target" })).toEqual({ searchId: "invalid-domain-target" });
    expect(addHomeParamsSchema.safeParse({ searchId: "search", actorUserId: "forged" }).success).toBe(false);
    expect(addHomePreviewRequestSchema.parse({ url: "" })).toEqual({ url: "" });
    expect(addHomeImportRequestSchema.parse({ links: " " })).toEqual({ links: " " });
    const value = { url: "https://example.com/home", facts: { state: " pa ", priceCents: 1.5, baths: 2.5,
      addressLine: ` ${"x".repeat(10_000)} `, garage: false, summary: null, traits: { jurisdiction: "city", fenced: null, stories: 1.5 } } };
    expect(addHomeSaveRequestSchema.parse(value)).toEqual(value);
    for (const extra of [{ actorUserId: "forged" }, { role: "buyer" }, { source: "zillow" }, { canonicalUrl: "https://example.com/forged" }, { fetcher: "live" }]) {
      expect(addHomeSaveRequestSchema.safeParse({ ...value, ...extra }).success).toBe(false);
      expect(addHomePreviewRequestSchema.safeParse({ url: value.url, ...extra }).success).toBe(false);
      expect(addHomeImportRequestSchema.safeParse({ links: value.url, ...extra }).success).toBe(false);
    }
    for (const extra of [{ fieldProvenance: {} }, { geocodeLatitude: 40 }, { countyFips: "42101" }, { ownerUserId: "forged" }]) {
      expect(addHomeSaveRequestSchema.safeParse({ ...value, facts: { ...value.facts, ...extra } }).success).toBe(false);
    }
    expect(addHomeSaveRequestSchema.safeParse({ ...value, facts: { priceCents: "100" } }).success).toBe(false);
    expect(addHomeSaveRequestSchema.safeParse({ ...value, facts: { traits: { fenced: "true" } } }).success).toBe(false);
    expect(addHomeSaveRequestSchema.safeParse({ ...value, facts: { traits: { actor: "forged" } } }).success).toBe(false);
    expect(addHomeSaveRequestSchema.safeParse({ ...value, facts: null }).success).toBe(false);
  });

  it("lets request schemas pass untrusted proof and gallery values to the domain's existing soft validators", () => {
    for (const metadata of [null, 1, false, "invalid", [1, null], { forged: "PRIVATE_PROOF" }]) {
      const input = { url: "https://example.com/home", imageUrl: metadata, photoUrls: metadata, readReceipt: metadata, revisedFields: metadata };
      expect(addHomeSaveRequestSchema.parse(input)).toEqual(input);
    }
  });

  it("keeps response schemas forward compatible while validating known fields and the save-only duplicate exception", () => {
    const searchId = crypto.randomUUID(), homeId = crypto.randomUUID(), href = `/s/${searchId}/homes/${homeId}`;
    const duplicate = { ok: false, code: "duplicate_home", homeId, href };
    expect(addHomeSaveResponseSchema.parse({ ...duplicate, inputEcho: "PRIVATE" })).toEqual(duplicate);
    expect(addHomeSaveResponseSchema.safeParse({ ok: false, code: "duplicate_home" }).success).toBe(false);
    expect(addHomeSaveResponseSchema.safeParse({ ...duplicate, homeId: "not-a-uuid" }).success).toBe(false);
    expect(addHomeSaveResponseSchema.safeParse({ ...duplicate, href: `/s/${searchId}/homes/${crypto.randomUUID()}` }).success).toBe(false);
    for (const schema of [addHomeContextResponseSchema, addHomePreviewResponseSchema, addHomeSaveResponseSchema, addHomeImportResponseSchema]) {
      expect(schema.parse({ ok: false, code: "future_refusal", field: "future_field", privateError: "PRIVATE" }))
        .toEqual({ ok: false, code: "future_refusal", field: "future_field" });
    }
    for (const schema of [addHomeContextResponseSchema, addHomePreviewResponseSchema, addHomeImportResponseSchema]) {
      expect(schema.parse({ ...duplicate, privateError: "PRIVATE" })).toEqual({ ok: false, code: "duplicate_home" });
    }
    const preview = { ok: true, data: { fetched: true, facts: { propertyType: "future_type", status: "future_status", rawHtml: "PRIVATE" },
      traits: { hvac: "future_hvac", providerData: "PRIVATE" }, uncertain: [], missing: [], matched: true, imageUrl: null, photoUrls: [], readReceipt: "opaque" } };
    const parsed = addHomePreviewResponseSchema.parse(preview);
    expect(JSON.stringify(parsed)).not.toMatch(/rawHtml|providerData|PRIVATE/);
    if (!parsed.ok || !parsed.data.fetched) throw new Error("Expected public fetched preview");
    expect(parsed.data.facts).toEqual({ propertyType: "future_type", status: "future_status" });
    expect(parsed.data.traits).toEqual({ hvac: "future_hvac" });
    expect(addHomePreviewResponseSchema.safeParse({ ...preview, data: { ...preview.data, matched: "true" } }).success).toBe(false);
    expect(addHomePreviewResponseSchema.safeParse({ ...preview, data: { ...preview.data, photoUrls: [1] } }).success).toBe(false);
    expect(addHomeContextResponseSchema.safeParse({ ok: true, data: { searchId, names: [1], closeHref: `/s/${searchId}` } }).success).toBe(false);
    expect(addHomeSaveResponseSchema.safeParse({ ok: true, data: { homeId, href: "https://outside.invalid/home" } }).success).toBe(false);
    const imported = { ok: true, data: { added: 1, already: 0, fromLink: 0, unread: false, skipped: 0, copy: "Summary", href: `/s/${searchId}` } };
    expect(addHomeImportResponseSchema.safeParse({ ...imported, data: { ...imported.data, added: -1 } }).success).toBe(false);
    expect(addHomeImportResponseSchema.safeParse({ ...imported, data: { ...imported.data, unread: 1 } }).success).toBe(false);
  });

  it("imports shared Add home schemas without server aliases", async () => {
    const result = await child(`
      const api = require("./lib/api/v1/add-home.ts");
      api.addHomeSaveRequestSchema.parse({ url: "https://example.com/home" });
      for (const name of ["Context", "Preview", "Save", "Import"]) {
        api["addHome" + name + "ResponseSchema"].parse({ ok: false, code: "future_refusal" });
      }
      console.log("pure Add home schemas imported");
    `);
    expect(result.stdout.trim()).toBe("pure Add home schemas imported");
  });

  it.each(["add-home-admission", "add-home-context", "add-home-preview", "add-home-transports", "add-home-save", "add-home-import"])("enforces %s's own server boundary and detects its removal", async name => {
    await expect(child(boundaryProbe(name, false))).rejects.toMatchObject({ code: 1,
      stderr: expect.stringContaining("This module cannot be imported from a Client Component module") });
    expect((await child(boundaryProbe(name, true))).stdout.trim()).toBe("unguarded Add home module imported");
  });

  it("guards all four handlers before authentication, scope validation or body access", async () => {
    const f = await apiFixture();
    for (const endpoint of await endpoints()) {
      const forbidden: (Record<string, string> | null)[] = [null, { "X-Realti-App": "" }, { "X-Realti-App": "  " },
        { origin: "http://localhost:3000" }, { origin: "null" }];
      for (const headers of forbidden) {
        const input = request(f, endpoint, "buyer", endpoint.method === "POST" ? "{" : undefined, headers ?? {});
        if (headers === null) input.headers.delete("X-Realti-App");
        const body = vi.spyOn(input, "body", "get");
        const response = await endpoint.handler(input, context(f, "bad-search"));
        expect(response.status, endpoint.name).toBe(403);
        expect(await response.json()).toEqual({ ok: false, code: "forbidden" });
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
      const input = request(f, endpoint, "anonymous", endpoint.method === "POST" ? "{" : undefined,
        { "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer" });
      const body = vi.spyOn(input, "body", "get"), response = await endpoint.handler(input, context(f));
      expect(response.status, endpoint.name).toBe(401);
      expect(await response.json()).toEqual({ ok: false, code: "unauthenticated" });
      expect(body).not.toHaveBeenCalled(); body.mockRestore();
    }
    expect(after).not.toHaveBeenCalled(); expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("denies removed, foreign and malformed search scopes before malformed JSON can do work", async () => {
    const f = await apiFixture(), fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_NETWORK"));
    const before = await f.db.select().from(homes), limits = await f.db.select().from(requestLimitEvents);
    for (const endpoint of await endpoints()) {
      for (const [role, searchId] of [["removed", f.searchId], ["nonmember", f.searchId], ["buyer", "malformed"], ["buyer", crypto.randomUUID()]] as const) {
        const input = request(f, endpoint, role, endpoint.method === "POST" ? "{" : undefined), body = vi.spyOn(input, "body", "get");
        const response = await endpoint.handler(input, context(f, searchId));
        expect(response.status, `${endpoint.name}/${role}/${searchId}`).toBe(404);
        expect(await response.json()).toEqual({ ok: false, code: "not_found" });
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
    }
    expect(await f.db.select().from(homes)).toEqual(before);
    expect(await f.db.select().from(requestLimitEvents)).toEqual(limits);
    expect(fetch).not.toHaveBeenCalled(); expect(after).not.toHaveBeenCalled();
  });

  it("uses Request-cookie identity for context and Save despite forged buyer headers and an ambient outsider", async () => {
    const f = await apiFixture(), api = await endpoints();
    for (const [role, name] of [["buyer", "Brianna Buyer"], ["partner", "Priya Partner"], ["realtor", "Riley Agent"], ["family", "Faye Family"]] as const) {
      await f.db.update(user).set({ name }).where(eq(user.id, f.actors[role].userId));
    }
    const headers = { "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer" };
    const ctx = api.find(endpoint => endpoint.name === "context")!, save = api.find(endpoint => endpoint.name === "save")!;
    const response = await ctx.handler(request(f, ctx, "partner", undefined, headers, "?actor=forged&role=buyer"), context(f));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { searchId: f.searchId, names: ["Brianna", "Riley", "Faye"], closeHref: `/s/${f.searchId}` } });
    const saved = await save.handler(request(f, save, "partner", JSON.stringify(payload(save)), headers), context(f));
    expect(saved.status).toBe(200);
    const raw = await saved.json();
    expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
    expect(Object.keys(raw.data).sort()).toEqual(["homeId", "href"]);
    const [home] = await f.db.select().from(homes).where(eq(homes.id, raw.data.homeId));
    expect(home.savedByUserId).toBe(f.actors.partner.userId);
    expect(raw.data.href).toBe(`/s/${f.searchId}/homes/${home.id}`);
    addHomeSaveResponseSchema.parse(raw);
  });

  it("rejects forbidden typed keys while preserving soft proof and image-validation outcomes", async () => {
    const f = await apiFixture(), api = await endpoints();
    for (const endpoint of api.filter(endpoint => endpoint.method === "POST")) {
      for (const extra of [{ actorUserId: f.actors.buyer.userId }, { role: "buyer" }, { fetcher: "live" }]) {
        const response = await endpoint.handler(request(f, endpoint, "buyer", JSON.stringify({ ...payload(endpoint), ...extra })), context(f));
        expect(response.status, endpoint.name).toBe(400);
        expect(await response.json()).toMatchObject({ ok: false, code: "validation" });
      }
    }
    const save = api.find(endpoint => endpoint.name === "save")!;
    for (const facts of [{ fieldProvenance: {} }, { countyFips: "42101" }, { priceCents: "100" }, { traits: { actor: "forged" } }, { traits: { fenced: "true" } }]) {
      const response = await save.handler(request(f, save, "buyer", JSON.stringify({ url: "https://example.com/strict", facts })), context(f));
      expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ ok: false, code: "validation" });
    }
    const input = { url: "https://example.com/soft-proof", facts: { summary: " User facts remain " },
      readReceipt: { forged: "PRIVATE_PROOF" }, revisedFields: [1], imageUrl: { forged: true }, photoUrls: "not-an-array" };
    const response = await save.handler(request(f, save, "buyer", JSON.stringify(input)), context(f));
    expect(response.status).toBe(200);
    const raw = await response.json(), [home] = await f.db.select().from(homes).where(eq(homes.id, raw.data.homeId));
    expect(home).toMatchObject({ summary: "User facts remain", imageUrl: null });
    expect(JSON.stringify(home)).not.toContain("PRIVATE_PROOF");
  });

  it("counts actual streamed UTF-8 bytes at 65,536 independently of Content-Length for all three writes", async () => {
    const f = await apiFixture(), fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NO_LIVE_FETCH"));
    for (const endpoint of (await endpoints()).filter(endpoint => endpoint.method === "POST")) {
      const json = JSON.stringify(payload(endpoint)), exact = json + " ".repeat(65536 - Buffer.byteLength(json));
      const before = await f.db.select().from(homes);
      const denied = await endpoint.handler(request(f, endpoint, "buyer", exact + " ", { "content-length": "1" }), context(f));
      expect(denied.status, endpoint.name).toBe(400);
      expect(await denied.json()).toMatchObject({ ok: false, code: "validation" });
      expect(await f.db.select().from(homes)).toEqual(before);
      const accepted = await endpoint.handler(request(f, endpoint, "buyer", exact, { "content-length": "999999" }), context(f));
      expect(accepted.status, endpoint.name).toBe(200);
      expect(accepted.headers.get("cache-control")).toBe("no-store");
    }
    expect(fetch).not.toHaveBeenCalled(); expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns the scoped duplicate exception only for Save without patching the existing home", async () => {
    const f = await apiFixture(), save = (await endpoints()).find(endpoint => endpoint.name === "save")!;
    const input = { url: "https://example.com/duplicate-contract", facts: { summary: "Original" } };
    const first = await save.handler(request(f, save, "partner", JSON.stringify(input)), context(f));
    expect(first.status).toBe(200);
    const created = await first.json(), before = await f.db.select().from(homes);
    const callbacks = vi.mocked(after).mock.calls.length;
    const duplicate = await save.handler(request(f, save, "buyer", JSON.stringify({ ...input, facts: { summary: "DO_NOT_PATCH" } })), context(f));
    expect(duplicate.status).toBe(409);
    const raw = await duplicate.json();
    expect(raw).toEqual({ ok: false, code: "duplicate_home", homeId: created.data.homeId, href: created.data.href });
    expect(addHomeSaveResponseSchema.parse(raw)).toEqual(raw);
    expect(await f.db.select().from(homes)).toEqual(before);
    expect(vi.mocked(after).mock.calls.length).toBe(callbacks);
  });

  it("keeps erasure fences active for all four handlers while rollout flags are off", async () => {
    const f = await apiFixture();
    vi.stubEnv("TRUST_DELETION_ENABLED", "false"); vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    const before = await f.db.select().from(homes), limits = await f.db.select().from(requestLimitEvents);
    for (const endpoint of await endpoints()) {
      const input = request(f, endpoint, "buyer", endpoint.method === "POST" ? "{" : undefined), body = vi.spyOn(input, "body", "get");
      const response = await endpoint.handler(input, context(f));
      expect(response.status, endpoint.name).toBe(404);
      expect(await response.json()).toEqual({ ok: false, code: "not_found" });
      expect(body).not.toHaveBeenCalled(); body.mockRestore();
    }
    expect(await f.db.select().from(homes)).toEqual(before);
    expect(await f.db.select().from(requestLimitEvents)).toEqual(limits);
    expect(after).not.toHaveBeenCalled();
  });

  it("keeps preview save and import hosts at the existing 90-second duration", async () => {
    const api = await endpoints();
    for (const name of ["preview", "save", "import"]) expect(api.find(endpoint => endpoint.name === name)?.maxDuration).toBe(90);
  });
});
