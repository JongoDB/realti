import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as token } from "../../app/api/photos/token/route";
import { completePhotoResponseSchema, deletePhotoResponseSchema, photoTokenResponseSchema } from "../../lib/api/v1/home-detail";
import { photoUploads, photos, searches } from "../../lib/db/schema";
import { createSearch } from "../../lib/searches/create-search";
import { saveHome } from "../../lib/homes/commands";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { completePhoto, preparePhoto } from "../../lib/photos/complete";
import { nextNodeRequest } from "../helpers/next-node-request";
import { captureLogStreams } from "../helpers/log-streams";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { apiFixture, apiRoles, readServerResponse, refusal, type ApiRole } from "./fixtures";

const { mint, invalidate } = vi.hoisted(() => ({ mint: vi.fn(), invalidate: vi.fn() }));
vi.mock("@vercel/blob/client", () => ({ generateClientTokenFromReadWriteToken: mint }));
vi.mock("next/cache", () => ({ revalidatePath: invalidate }));

type Fixture = Awaited<ReturnType<typeof fixture>>;
type HomeContext = { params: Promise<{ searchId: string; homeId: string }> };
type PhotoContext = { params: Promise<{ searchId: string; homeId: string; photoId: string }> };
const completeModules = import.meta.glob<{ POST: (request: Request, context: HomeContext) => Promise<Response> }>("../../app/api/v1/searches/[[]searchId]/homes/[[]homeId]/photos/complete/route.ts");
const deleteModules = import.meta.glob<{ DELETE: (request: Request, context: PhotoContext) => Promise<Response> }>("../../app/api/v1/searches/[[]searchId]/homes/[[]homeId]/photos/[[]photoId]/route.ts");

async function completeRoute() {
  const load = Object.values(completeModules)[0];
  expect(load, "public photo completion POST exists").toBeTypeOf("function");
  return (await load()).POST;
}
async function deleteRoute() {
  const load = Object.values(deleteModules)[0];
  expect(load, "public photo DELETE exists").toBeTypeOf("function");
  return (await load()).DELETE;
}
async function fixture() {
  const f = await apiFixture();
  const store = createMemoryBlobStore();
  setBlobStoreForTests(store);
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
  return { ...f, store, image };
}
function request(f: Fixture, role: ApiRole, path: string, method: string, body?: unknown, extraHeaders?: HeadersInit) {
  const headers = new Headers({ "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) });
  new Headers(extraHeaders).forEach((value, key) => headers.set(key, value));
  if (body !== undefined) headers.set("content-type", "application/json");
  return nextNodeRequest(new Request(`http://localhost:3000${path}`, { method, headers }),
    body === undefined ? [] : [new TextEncoder().encode(JSON.stringify(body))]);
}
function tokenBody(f: Fixture) {
  return { searchId: f.searchId, homeId: f.homeId, contentType: "image/png", byteSize: f.image.length };
}
function context(f: Fixture): HomeContext { return { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) }; }
function photoContext(f: Fixture, photoId: string): PhotoContext { return { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId, photoId }) }; }
function photoPath(f: Fixture, tail: string) { return `/api/v1/searches/${f.searchId}/homes/${f.homeId}/photos/${tail}`; }
async function pending(f: Fixture, role: "buyer" | "partner" = "buyer") {
  const prepared = await preparePhoto(f.actors[role].userId, f.searchId, f.homeId, { contentType: "image/png", byteSize: f.image.length });
  if (!prepared.ok) throw new Error(prepared.code);
  await f.store.put(prepared.storageKey, f.image, "image/png");
  return prepared;
}
async function published(f: Fixture, role: "buyer" | "partner" = "buyer") {
  const upload = await pending(f, role);
  const result = await completePhoto(f.actors[role].userId, f.searchId, f.homeId, upload.storageKey);
  if (!result.ok) throw new Error(result.code);
  return result;
}
async function flat(response: Response) {
  const raw = await response.json();
  expect(Object.keys(raw).sort()).toEqual(raw.ok
    ? [...(Object.hasOwn(raw, "clientToken") ? ["clientToken"] : []), "ok", "storageKey", "uploadId"]
    : ["code", "ok"]);
  return photoTokenResponseSchema.parse(raw);
}

beforeEach(() => { mint.mockReset().mockResolvedValue("fixture-client-token"); invalidate.mockReset(); vi.stubEnv("BLOB_READ_WRITE_TOKEN", "fixture-blob-write-token"); });
afterEach(() => { setBlobStoreForTests(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("docs/specs/native-apps.md 99c: native photo commands", () => {
  it("mints the existing flat photo token protocol using the actual native request cookie", async () => {
    const f = await fixture();
    // apiFixture leaves the unrelated nonmember's cookie in ambient headers.
    const response = await token(request(f, "partner", "/api/photos/token", "POST", tokenBody(f)));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const result = await flat(response);
    expect(result).toMatchObject({ ok: true, clientToken: "fixture-client-token" });
    if (!result.ok) throw new Error(result.code);
    expect(mint).toHaveBeenCalledExactlyOnceWith({ token: "fixture-blob-write-token", pathname: result.storageKey,
      maximumSizeInBytes: f.image.length, allowedContentTypes: ["image/png"], addRandomSuffix: false, allowOverwrite: true });
    expect(await f.db.select().from(photoUploads)).toEqual([expect.objectContaining({ id: result.uploadId, uploadedByUserId: f.actors.partner.userId })]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("publishes a pending upload through the public completion POST without cache invalidation", async () => {
    const post = await completeRoute();
    const f = await fixture();
    const upload = await pending(f, "partner");
    const response = await post(request(f, "partner", photoPath(f, "complete"), "POST", { storageKey: upload.storageKey }), context(f));
    expect(response.status).toBe(200);
    const result = await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"]);
    expect(result).toMatchObject({ ok: true, data: { position: 0 } });
    if (!result.ok) throw new Error(result.code);
    const [photo] = await f.db.select().from(photos).where(eq(photos.id, result.data.photoId));
    expect(photo.uploadedByUserId).toBe(f.actors.partner.userId);
    expect((await sharp(f.store.objects.get(photo.storageKey)!.body).metadata()).format).toBe("webp");
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("deletes an owned photo with a real Next empty stream and invalidates detail then list", async () => {
    const remove = await deleteRoute();
    const f = await fixture();
    const photo = await published(f, "partner");
    const response = await remove(request(f, "partner", photoPath(f, photo.photoId), "DELETE"), photoContext(f, photo.photoId));
    expect(response.status).toBe(200);
    expect(await readServerResponse(response, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: true, data: { photoId: photo.photoId } });
    expect(await f.db.select().from(photos)).toHaveLength(0);
    expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/homes/${f.homeId}`], [`/s/${f.searchId}`]]);
  });

  it.each(apiRoles)("admits only editable members before minting for %s", async role => {
    const f = await fixture();
    const response = await token(request(f, role, "/api/photos/token", "POST", tokenBody(f)));
    const denied = refusal(role, true);
    expect(response.status).toBe(denied?.status ?? 200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const result = await flat(response);
    if (denied) {
      expect(result).toEqual({ ok: false, code: denied.code });
      expect(mint).not.toHaveBeenCalled();
      expect(await f.db.select().from(photoUploads)).toHaveLength(0);
    } else expect(mint).toHaveBeenCalledTimes(1);
  });

  it("never downgrades a present native header into the browser Origin path", async () => {
    const f = await fixture();
    for (const app of ["", " ", "0.2.0/1"]) {
      for (const origin of [undefined, "", "null", "http://localhost:3000", "https://foreign.example"]) {
        if (app.trim() && origin === undefined) continue;
        const headers = new Headers({ "X-Realti-App": app });
        if (origin !== undefined) headers.set("origin", origin);
        const response = await token(request(f, "buyer", "/api/photos/token", "POST", tokenBody(f), headers));
        expect(response.status).toBe(403);
        expect(await flat(response)).toEqual({ ok: false, code: "forbidden" });
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
      }
    }
    expect(mint).not.toHaveBeenCalled();
    expect(await f.db.select().from(photoUploads)).toHaveLength(0);
  });

  it("preserves the same-origin browser token path without a native header", async () => {
    const f = await fixture();
    setTestRequestHeaders(new Headers({ cookie: f.actors.buyer.cookie }));
    const browser = (origin?: string) => nextNodeRequest(new Request("http://localhost:3000/api/photos/token", {
      method: "POST", headers: { ...(origin === undefined ? {} : { origin }), "content-type": "application/json" },
    }), [new TextEncoder().encode(JSON.stringify(tokenBody(f)))]);
    for (const origin of [undefined, "https://foreign.example"]) {
      const response = await token(browser(origin));
      expect(response.status).toBe(403);
      expect(await flat(response)).toEqual({ ok: false, code: "forbidden" });
    }
    const response = await token(browser("http://localhost:3000"));
    expect(response.status).toBe(200);
    expect(await flat(response)).toMatchObject({ ok: true, clientToken: "fixture-client-token" });
    expect(mint).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("strictly bounds native control JSON without trusting Content-Length or forged fields", async () => {
    const f = await fixture();
    for (const body of [null, [], {}, { ...tokenBody(f), actor: f.actors.buyer.userId }, { ...tokenBody(f), pathname: "forged-object" },
      { ...tokenBody(f), byteSize: "97" }, { ...tokenBody(f), clientToken: "forged-token" }]) {
      const response = await token(request(f, "buyer", "/api/photos/token", "POST", body));
      expect(response.status).toBe(400);
      expect(await flat(response)).toEqual({ ok: false, code: "validation" });
    }
    const json = JSON.stringify(tokenBody(f));
    const streamed = (size: number) => nextNodeRequest(new Request("http://localhost:3000/api/photos/token", {
      method: "POST", headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors.buyer.cookie, "content-length": "1" },
    }), [new TextEncoder().encode(json), new TextEncoder().encode(" ".repeat(size - json.length))]);
    const tooLarge = await token(streamed(65537));
    expect(tooLarge.status).toBe(400);
    expect(await flat(tooLarge)).toEqual({ ok: false, code: "validation" });
    expect(mint).not.toHaveBeenCalled();
    expect(await f.db.select().from(photoUploads)).toHaveLength(0);
    const exact = await token(streamed(65536));
    expect(exact.status).toBe(200);
    expect(await flat(exact)).toMatchObject({ ok: true });
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("preserves domain MIME, declared size and eight-slot cap decisions before minting", async () => {
    const f = await fixture();
    for (const [patch, code] of [
      [{ contentType: "image/svg+xml" }, "photo_type"], [{ contentType: "image/heic" }, "photo_type"],
      [{ byteSize: 0 }, "photo_too_large"], [{ byteSize: -1 }, "photo_too_large"],
      [{ byteSize: 1.5 }, "photo_too_large"], [{ byteSize: 4_000_001 }, "photo_too_large"],
    ] as const) {
      const response = await token(request(f, "buyer", "/api/photos/token", "POST", { ...tokenBody(f), ...patch }));
      expect(response.status).toBe(400);
      expect(await flat(response)).toEqual({ ok: false, code });
    }
    expect(mint).not.toHaveBeenCalled();
    for (let i = 0; i < 8; i++) {
      const response = await token(request(f, "buyer", "/api/photos/token", "POST", { ...tokenBody(f), byteSize: 4_000_000 }));
      expect(response.status).toBe(200);
      expect(await flat(response)).toMatchObject({ ok: true });
    }
    const capped = await token(request(f, "buyer", "/api/photos/token", "POST", tokenBody(f)));
    expect(capped.status).toBe(409);
    expect(await flat(capped)).toEqual({ ok: false, code: "photo_cap" });
    expect(mint).toHaveBeenCalledTimes(8);
    expect(await f.db.select().from(photoUploads)).toHaveLength(8);
  });

  it("does not mint for a malformed, wrong-search or suspended home", async () => {
    const f = await fixture();
    const other = await createSearch(f.actors.buyer.userId, "Other search");
    if (!other.ok) throw new Error(other.code);
    const otherHome = await saveHome(f.actors.buyer.userId, other.searchId, { url: "https://example.com/other" });
    if (!otherHome.ok) throw new Error(otherHome.code);
    for (const patch of [{ homeId: "invalid" }, { searchId: "invalid" }, { homeId: otherHome.homeId }, { homeId: crypto.randomUUID() }]) {
      const response = await token(request(f, "buyer", "/api/photos/token", "POST", { ...tokenBody(f), ...patch }));
      expect(response.status).toBe(404);
      expect(await flat(response)).toEqual({ ok: false, code: "not_found" });
    }
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    const fenced = await token(request(f, "buyer", "/api/photos/token", "POST", tokenBody(f)));
    expect(fenced.status).toBe(404);
    expect(await flat(fenced)).toEqual({ ok: false, code: "not_found" });
    expect(mint).not.toHaveBeenCalled();
    expect(await f.db.select().from(photoUploads)).toHaveLength(0);
  });

  it("keeps the existing prepared response without clientToken when Blob signing is unconfigured", async () => {
    const f = await fixture();
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", " ");
    const response = await token(request(f, "buyer", "/api/photos/token", "POST", tokenBody(f)));
    expect(response.status).toBe(200);
    expect(await flat(response)).toEqual({ ok: true, uploadId: expect.any(String), storageKey: expect.any(String) });
    expect(mint).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("returns fixed native configuration and signing errors without leaking private locators or causes", async () => {
    const f = await fixture();
    const logs = captureLogStreams();
    vi.stubEnv("BETTER_AUTH_URL", "private-configuration-canary");
    const invalid = await token(request(f, "buyer", "/api/photos/token", "POST", tokenBody(f)));
    expect(invalid.status).toBe(500);
    expect(await flat(invalid)).toEqual({ ok: false, code: "configuration_invalid" });
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    mint.mockImplementationOnce(async (options: { pathname: string }) => {
      throw new Error(`private-signing-canary ${options.pathname}`, { cause: new Error("private-cause-canary") });
    });
    const failed = await token(request(f, "buyer", "/api/photos/token", "POST", tokenBody(f)));
    expect(failed.status).toBe(500);
    expect(await flat(failed)).toEqual({ ok: false, code: "server_error" });
    expect(logs.lines().join("\n")).not.toMatch(/private-configuration-canary|private-signing-canary|private-cause-canary|homes\//);
    expect(logs.lines().map(line => JSON.parse(line).code)).toEqual(["configuration_invalid", "server_error"]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(apiRoles)("preserves completion and photo-delete role decisions for %s", async role => {
    const f = await fixture();
    const post = await completeRoute();
    const remove = await deleteRoute();
    const upload = await pending(f, role === "partner" ? "partner" : "buyer");
    const response = await post(request(f, role, photoPath(f, "complete"), "POST", { storageKey: upload.storageKey }), context(f));
    const denied = refusal(role, true);
    expect(response.status).toBe(denied?.status ?? 200);
    const result = await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"]);
    if (denied) expect(result).toEqual({ ok: false, code: denied.code });
    else expect(result).toMatchObject({ ok: true });
    expect(invalidate).not.toHaveBeenCalled();
    // A separate actual ready photo also exercises delete denial without
    // depending on the preceding completion being allowed for this role.
    const photo = await published(f, role === "partner" ? "partner" : "buyer");
    const deleted = await remove(request(f, role, photoPath(f, photo.photoId), "DELETE"), photoContext(f, photo.photoId));
    expect(deleted.status).toBe(denied?.status ?? 200);
    expect(await readServerResponse(deleted, deletePhotoResponseSchema, ["photoId"])).toEqual(denied
      ? { ok: false, code: denied.code } : { ok: true, data: { photoId: photo.photoId } });
    expect(invalidate).toHaveBeenCalledTimes(denied ? 0 : 2);
  });

  it("preserves uploader ownership, buyer authority and completed-key validation", async () => {
    const f = await fixture();
    const post = await completeRoute();
    const remove = await deleteRoute();
    const buyerUpload = await pending(f);
    const foreign = await post(request(f, "partner", photoPath(f, "complete"), "POST", { storageKey: buyerUpload.storageKey }), context(f));
    expect(foreign.status).toBe(403);
    expect(await readServerResponse(foreign, completePhotoResponseSchema, ["photoId", "position"])).toEqual({ ok: false, code: "forbidden" });
    const partnerUpload = await pending(f, "partner");
    const response = await post(request(f, "buyer", photoPath(f, "complete"), "POST", { storageKey: partnerUpload.storageKey }), context(f));
    const result = await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"]);
    expect(response.status).toBe(200);
    if (!result.ok) throw new Error(result.code);
    const [photo] = await f.db.select().from(photos).where(eq(photos.id, result.data.photoId));
    expect(photo.uploadedByUserId).toBe(f.actors.partner.userId);
    const replay = await post(request(f, "buyer", photoPath(f, "complete"), "POST", { storageKey: partnerUpload.storageKey }), context(f));
    expect(replay.status).toBe(400);
    expect(await readServerResponse(replay, completePhotoResponseSchema, ["photoId", "position"])).toEqual({ ok: false, code: "validation" });
    const buyerPhoto = await published(f);
    const partnerDelete = await remove(request(f, "partner", photoPath(f, buyerPhoto.photoId), "DELETE"), photoContext(f, buyerPhoto.photoId));
    expect(partnerDelete.status).toBe(403);
    expect(await readServerResponse(partnerDelete, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: false, code: "forbidden" });
    expect(invalidate).not.toHaveBeenCalled();
    const buyerDelete = await remove(request(f, "buyer", photoPath(f, photo.id), "DELETE"), photoContext(f, photo.id));
    expect(buyerDelete.status).toBe(200);
    expect(await readServerResponse(buyerDelete, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: true, data: { photoId: photo.id } });
    expect((await f.db.select().from(photos).where(eq(photos.id, buyerPhoto.photoId)))[0].position).toBe(buyerPhoto.position);
  });

  it("rejects nonempty delete bodies and malformed completion controls without changing photos", async () => {
    const f = await fixture();
    const post = await completeRoute();
    const remove = await deleteRoute();
    const photo = await published(f);
    for (const body of [null, {}, { storageKey: "unused", actor: f.actors.buyer.userId }, { storageKey: "unused", byteSize: 1 }]) {
      const response = await post(request(f, "buyer", photoPath(f, "complete"), "POST", body), context(f));
      expect(response.status).toBe(400);
      expect(await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"])).toEqual({ ok: false, code: "validation" });
    }
    for (const body of [{}, null, " "]) {
      const response = await remove(request(f, "buyer", photoPath(f, photo.photoId), "DELETE", body), photoContext(f, photo.photoId));
      expect(response.status).toBe(400);
      expect(await readServerResponse(response, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: false, code: "validation" });
    }
    expect(await f.db.select().from(photos)).toHaveLength(1);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(["family", "realtor"] as const)("refuses photo DELETE for %s before consuming valid or malformed body bytes", async role => {
    const f = await fixture();
    const remove = await deleteRoute();
    const photo = await published(f);
    for (const text of ["{}", "{"]) {
      const input = nextNodeRequest(new Request(`http://localhost:3000${photoPath(f, photo.photoId)}`, {
        method: "DELETE", headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors[role].cookie },
      }), [new TextEncoder().encode(text)]);
      const body = vi.spyOn(input, "body", "get");
      const response = await remove(input, photoContext(f, photo.photoId));
      expect(response.status).toBe(403);
      expect(await readServerResponse(response, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: false, code: "forbidden" });
      expect(input.bodyUsed).toBe(false);
      expect(body).not.toHaveBeenCalled();
      body.mockRestore();
    }
    expect(await f.db.select().from(photos)).toEqual([expect.objectContaining({ id: photo.photoId })]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  describe.each(["complete", "delete"] as const)("99c-2: %s photo home admission", command => {
    it.each([
      { role: "family" as const, existingFirst: false },
      { role: "family" as const, existingFirst: true },
      { role: "realtor" as const, existingFirst: false },
      { role: "realtor" as const, existingFirst: true },
    ])("checks missing/cross-search scope before visible $role refusal, existingFirst=$existingFirst", async ({ role, existingFirst }) => {
      const f = await fixture();
      const post = await completeRoute();
      const remove = await deleteRoute();
      const photo = await published(f);
      const upload = await pending(f);
      const other = await createSearch(f.actors.buyer.userId, "Other search");
      if (!other.ok) throw new Error(other.code);
      const foreign = await saveHome(f.actors.buyer.userId, other.searchId, { url: "https://example.com/cross-search-photo" });
      if (!foreign.ok) throw new Error(foreign.code);
      const targets = [
        { homeId: crypto.randomUUID(), status: 404, code: "not_found" },
        { homeId: foreign.homeId, status: 404, code: "not_found" },
        { homeId: f.homeId, status: 403, code: "forbidden" },
      ];
      if (existingFirst) targets.reverse();
      const before = { photos: await f.db.select().from(photos), uploads: await f.db.select().from(photoUploads), objects: [...f.store.objects.entries()] };
      const readBlob = vi.spyOn(f.store, "read");
      const writeBlob = vi.spyOn(f.store, "put");
      const deleteBlob = vi.spyOn(f.store, "delete");
      for (const target of targets) {
        for (const text of [JSON.stringify(command === "complete" ? { storageKey: upload.storageKey } : {}), "{"]) {
          const path = `/api/v1/searches/${f.searchId}/homes/${target.homeId}/photos/${command === "complete" ? "complete" : photo.photoId}`;
          const input = nextNodeRequest(new Request(`http://localhost:3000${path}`, {
            method: command === "complete" ? "POST" : "DELETE",
            headers: { "X-Realti-App": "0.2.0/1", cookie: f.actors[role].cookie },
          }), [new TextEncoder().encode(text)]);
          const body = vi.spyOn(input, "body", "get");
          const params = { searchId: f.searchId, homeId: target.homeId };
          const response = command === "complete"
            ? await post(input, { params: Promise.resolve(params) })
            : await remove(input, { params: Promise.resolve({ ...params, photoId: photo.photoId }) });
          expect(response.status).toBe(target.status);
          const result = command === "complete"
            ? await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"])
            : await readServerResponse(response, deletePhotoResponseSchema, ["photoId"]);
          expect(result).toEqual({ ok: false, code: target.code });
          expect(input.bodyUsed).toBe(false);
          expect(body).not.toHaveBeenCalled();
          body.mockRestore();
        }
      }
      expect({ photos: await f.db.select().from(photos), uploads: await f.db.select().from(photoUploads), objects: [...f.store.objects.entries()] }).toEqual(before);
      expect(readBlob).not.toHaveBeenCalled();
      expect(writeBlob).not.toHaveBeenCalled();
      expect(deleteBlob).not.toHaveBeenCalled();
      expect(mint).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
    });
  });

  it("returns real byte/type refusals without publication or cache invalidation", async () => {
    const f = await fixture();
    const post = await completeRoute();
    for (const [bytes, code] of [
      [new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), "photo_type"],
      [new Uint8Array([1, 2, 3]), "photo_type"], [new Uint8Array(4_000_001), "photo_too_large"],
    ] as const) {
      const upload = await pending(f);
      await f.store.put(upload.storageKey, bytes, "image/png");
      const response = await post(request(f, "buyer", photoPath(f, "complete"), "POST", { storageKey: upload.storageKey }), context(f));
      expect(response.status).toBe(400);
      expect(await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"])).toEqual({ ok: false, code });
    }
    expect(await f.db.select().from(photos)).toHaveLength(0);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does not publish or delete after a search fence, including suspension after generated PUT", async () => {
    const f = await fixture();
    const post = await completeRoute();
    const remove = await deleteRoute();
    const photo = await published(f);
    const upload = await pending(f);
    const put = f.store.put.bind(f.store);
    f.store.put = async (...args) => {
      await put(...args);
      await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    };
    const response = await post(request(f, "buyer", photoPath(f, "complete"), "POST", { storageKey: upload.storageKey }), context(f));
    expect(response.status).toBe(404);
    expect(await readServerResponse(response, completePhotoResponseSchema, ["photoId", "position"])).toEqual({ ok: false, code: "not_found" });
    const deleted = await remove(request(f, "buyer", photoPath(f, photo.photoId), "DELETE"), photoContext(f, photo.photoId));
    expect(deleted.status).toBe(404);
    expect(await readServerResponse(deleted, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(photos)).toEqual([expect.objectContaining({ id: photo.photoId })]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refuses wrong-home targets before reading controls and scopes ready photo IDs", async () => {
    const f = await fixture();
    const post = await completeRoute();
    const remove = await deleteRoute();
    const other = await saveHome(f.actors.buyer.userId, f.searchId, { url: "https://example.com/second-home" });
    if (!other.ok) throw new Error(other.code);
    const photo = await published(f);
    const wrongHomeContext = { params: Promise.resolve({ searchId: f.searchId, homeId: crypto.randomUUID() }) };
    const deniedRequest = request(f, "buyer", photoPath(f, "complete"), "POST", { storageKey: "private-key-canary" });
    const reader = vi.spyOn(deniedRequest, "body", "get");
    const denied = await post(deniedRequest, wrongHomeContext);
    expect(denied.status).toBe(404);
    expect(await readServerResponse(denied, completePhotoResponseSchema, ["photoId", "position"])).toEqual({ ok: false, code: "not_found" });
    expect(reader).not.toHaveBeenCalled();
    for (const photoId of [photo.photoId, crypto.randomUUID(), "invalid"]) {
      const response = await remove(request(f, "buyer", photoPath(f, photoId), "DELETE"), {
        params: Promise.resolve({ searchId: f.searchId, homeId: other.homeId, photoId }),
      });
      expect(response.status).toBe(404);
      expect(await readServerResponse(response, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: false, code: "not_found" });
    }
    expect(await f.db.select().from(photos)).toEqual([expect.objectContaining({ id: photo.photoId })]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("retains post-commit best-effort disposal and does not renumber surviving positions", async () => {
    const f = await fixture();
    const remove = await deleteRoute();
    const first = await published(f);
    const second = await published(f);
    expect([first.position, second.position]).toEqual([0, 1]);
    f.store.delete = async () => { throw new Error("synthetic disposal failure"); };
    const logs = captureLogStreams();
    const response = await remove(request(f, "buyer", photoPath(f, first.photoId), "DELETE"), photoContext(f, first.photoId));
    expect(response.status).toBe(200);
    expect(await readServerResponse(response, deletePhotoResponseSchema, ["photoId"])).toEqual({ ok: true, data: { photoId: first.photoId } });
    expect(await f.db.select().from(photos)).toEqual([expect.objectContaining({ id: second.photoId, position: 1 })]);
    expect(f.store.objects.size).toBe(2);
    expect(logs.lines().join("\n")).not.toContain("synthetic disposal failure");
    expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/homes/${f.homeId}`], [`/s/${f.searchId}`]]);
  });
});
