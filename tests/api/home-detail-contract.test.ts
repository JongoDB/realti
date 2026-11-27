import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { minAppBuild, nativeApi } from "../../lib/version";
import {
  commentBodySchema, commentParamsSchema, commentResponseSchema, completePhotoRequestSchema,
  completePhotoResponseSchema, deletePhotoResponseSchema, factsCheckResponseSchema,
  homeDetailParamsSchema, householdNoteBodySchema, householdNoteParamsSchema,
  householdNoteResponseSchema, nativePhotoTokenRequestSchema, photoParamsSchema, photoTokenResponseSchema,
} from "../../lib/api/v1/home-detail";
import { homeDetailResponseSchema } from "../../lib/api/v1/home-detail-view-schema";
import { comments, householdNotes, photos, photoUploads, searches, user, votes } from "../../lib/db/schema";
import { addComment, addHouseholdNote, setVote } from "../../lib/homes/collaborate";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { apiFixture, type ApiRole } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(), after: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Params = { searchId: string; homeId: string; commentId?: string; noteId?: string; photoId?: string };
type Handler = (request: Request, context: { params: Promise<Params> }) => Promise<Response>;
type Endpoint = { name: string; method: string; path: string; handler: Handler };
async function endpoints(): Promise<Endpoint[]> {
  const root = "../../app/api/v1/searches/[searchId]/homes/[homeId]/";
  const detail = await import("../../app/api/v1/searches/[searchId]/homes/[homeId]/route");
  const vote = await import("../../app/api/v1/searches/[searchId]/homes/[homeId]/vote/route");
  const token = await import("../../app/api/photos/token/route");
  const routes: Endpoint[] = [
    { name: "detail", method: "GET", path: "", handler: detail.GET },
    { name: "setVote", method: "PUT", path: "/vote", handler: vote.PUT },
    { name: "clearVote", method: "DELETE", path: "/vote", handler: vote.DELETE },
    { name: "token", method: "POST", path: "/api/photos/token", handler: token.POST },
  ];
  for (const [name, path, method] of [
    ["comment", "comments", "POST"], ["deleteComment", "comments/[commentId]", "DELETE"],
    ["note", "household-notes", "POST"], ["editNote", "household-notes/[noteId]", "PATCH"],
    ["deleteNote", "household-notes/[noteId]", "DELETE"], ["completePhoto", "photos/complete", "POST"],
    ["deletePhoto", "photos/[photoId]", "DELETE"], ["checkFacts", "facts/check", "POST"],
  ] as const) {
    const routeModule = await import(root + path + "/route");
    routes.push({ name, path: "/" + path, method, handler: routeModule[method] });
  }
  for (const route of routes) expect(route.handler, route.name).toBeTypeOf("function");
  return routes;
}
function context(f: Fixture, endpoint: Endpoint, extra: Partial<Params> = {}) {
  const params: Params = { searchId: f.searchId, homeId: f.homeId };
  for (const key of ["commentId", "noteId", "photoId"] as const) {
    if (endpoint.path.includes(`[${key}]`)) params[key] = extra[key] ?? crypto.randomUUID();
  }
  return { params: Promise.resolve(params) };
}
function request(f: Fixture, endpoint: Endpoint, role: ApiRole = "buyer", body?: string, headers: Record<string, string> = {}) {
  const path = endpoint.name === "token" ? endpoint.path : `/api/v1/searches/${f.searchId}/homes/${f.homeId}${endpoint.path}`;
  const input = new Request(`http://localhost:3000${path}`, { method: endpoint.method, headers: {
    "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }), ...headers,
  } });
  const bytes = body === undefined ? [] : [new TextEncoder().encode(body)];
  return nextNodeRequest(input, bytes);
}
function payload(f: Fixture, endpoint: Endpoint) {
  if (endpoint.name === "setVote") return JSON.stringify({ vote: "yes", note: "Public vote" });
  if (endpoint.name === "token") return JSON.stringify({ searchId: f.searchId, homeId: f.homeId, contentType: "image/png", byteSize: 10 });
  if (endpoint.name === "completePhoto") return JSON.stringify({ storageKey: "PRIVATE_PENDING_KEY" });
  return endpoint.method === "GET" || endpoint.method === "DELETE" || endpoint.name === "checkFacts"
    ? undefined : JSON.stringify({ body: "Public text" });
}
async function resources(f: Fixture) {
  const comment = await addComment(f.actors.buyer.userId, f.searchId, f.homeId, "Public comment");
  const note = await addHouseholdNote(f.actors.buyer.userId, f.searchId, f.homeId, "Private household text");
  if (!comment.ok || !note.ok) throw new Error("Expected collaboration resources");
  const [photo] = await f.db.insert(photos).values({ homeId: f.homeId, uploadedByUserId: f.actors.buyer.userId,
    storageKey: "PRIVATE_PHOTO_STORAGE_KEY", contentType: "image/webp", byteSize: 10, position: 0 }).returning({ id: photos.id });
  return { commentId: comment.commentId, noteId: note.noteId, photoId: photo.id };
}

const searchId = "12345678-1234-1234-1234-123456789012";
const homeId = "abcdef01-1234-1234-1234-123456789012";

describe("docs/specs/native-apps.md · RLT-172 Home detail API contract", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); setBlobStoreForTests(null); });
  it("retains the additive API counter through the 99d release without changing minAppBuild", () => {
    expect(nativeApi).toBe(6);
    expect(minAppBuild).toBe(0);
  });

  it("imports the shared control and view contracts in an unaliased client-side Node process", async () => {
    const childEnv: NodeJS.ProcessEnv = { ...localNodeEnv() };
    Reflect.deleteProperty(childEnv, "NODE_ENV");
    Reflect.deleteProperty(childEnv, "NODE_OPTIONS");
    const result = await promisify(execFile)(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", `
      const controls = require("./lib/api/v1/home-detail.ts");
      const view = require("./lib/api/v1/home-detail-view-schema.ts");
      controls.commentBodySchema.parse({ body: "Public text" });
      view.homeDetailResponseSchema.parse({ ok: false, code: "future_refusal" });
      console.log("pure contracts imported");
    `], { cwd: fileURLToPath(new URL("../../", import.meta.url)), env: childEnv, encoding: "utf8" });
    expect(result.stdout.trim()).toBe("pure contracts imported");
  });

  it("keeps target objects strict without replacing the commands' malformed-ID admission", () => {
    for (const [schema, value] of [
      [homeDetailParamsSchema, { searchId: "bad", homeId: "bad" }],
      [commentParamsSchema, { searchId: "bad", homeId: "bad", commentId: "bad" }],
      [householdNoteParamsSchema, { searchId: "bad", homeId: "bad", noteId: "bad" }],
      [photoParamsSchema, { searchId: "bad", homeId: "bad", photoId: "bad" }],
    ] as const) {
      expect(schema.parse(value)).toEqual(value);
      expect(schema.safeParse({ ...value, actorUserId: "forged" }).success).toBe(false);
      expect(schema.safeParse({ ...value, searchId: 1 }).success).toBe(false);
    }
  });

  it("leaves trim-dependent comment and household-note lengths to the existing commands", () => {
    for (const schema of [commentBodySchema, householdNoteBodySchema]) {
      const body = ` ${"x".repeat(2000)} `;
      expect(schema.parse({ body })).toEqual({ body });
      expect(schema.safeParse({ body: 1 }).success).toBe(false);
      for (const extra of [{ authorUserId: "forged" }, { actorUserId: "forged" }, { role: "buyer" }, { sessionCreatedAt: "2026-11-26" }]) {
        expect(schema.safeParse({ body: "A note", ...extra }).success).toBe(false);
      }
    }
  });

  it("keeps native photo control payloads strict while preserving domain MIME and byte-size refusals", () => {
    const body = { searchId, homeId, contentType: "image/png", byteSize: 100 };
    expect(nativePhotoTokenRequestSchema.parse(body)).toEqual(body);
    expect(nativePhotoTokenRequestSchema.parse({ ...body, contentType: "image/svg+xml", byteSize: 4_000_001 }))
      .toEqual({ ...body, contentType: "image/svg+xml", byteSize: 4_000_001 });
    for (const extra of [{ storageKey: "arbitrary/path" }, { pathname: "arbitrary/path" }, { actorUserId: "forged" }, { allowOverwrite: true }]) {
      expect(nativePhotoTokenRequestSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
    expect(nativePhotoTokenRequestSchema.safeParse({ ...body, byteSize: "100" }).success).toBe(false);
    expect(completePhotoRequestSchema.parse({ storageKey: "command-validates-key" })).toEqual({ storageKey: "command-validates-key" });
    expect(completePhotoRequestSchema.safeParse({ storageKey: "key", uploadedByUserId: "forged" }).success).toBe(false);
    expect(completePhotoRequestSchema.safeParse({ storageKey: 1 }).success).toBe(false);
  });

  it("preserves the outside-v1 flat photo token protocol and strips future response metadata", () => {
    const data = { uploadId: "upload", storageKey: `homes/${homeId}/upload`, clientToken: "scoped-client-capability" };
    expect(photoTokenResponseSchema.parse({ ok: true, ...data, futureMetadata: true })).toEqual({ ok: true, ...data });
    expect(photoTokenResponseSchema.parse({ ok: true, uploadId: data.uploadId, storageKey: data.storageKey }))
      .toEqual({ ok: true, uploadId: data.uploadId, storageKey: data.storageKey });
    expect(photoTokenResponseSchema.safeParse({ ok: true, data }).success).toBe(false);
    expect(photoTokenResponseSchema.safeParse({ ok: true, ...data, clientToken: 1 }).success).toBe(false);
    expect(photoTokenResponseSchema.parse({ ok: false, code: "future_photo_refusal", privateFailure: "PRIVATE" }))
      .toEqual({ ok: false, code: "future_photo_refusal" });
  });

  it("keeps v1 mutation envelopes distinct from token responses and accepts future error codes", () => {
    for (const schema of [commentResponseSchema, householdNoteResponseSchema, completePhotoResponseSchema, deletePhotoResponseSchema, factsCheckResponseSchema]) {
      expect(schema.parse({ ok: false, code: "future_refusal", field: "body", privateFailure: "PRIVATE" }))
        .toEqual({ ok: false, code: "future_refusal", field: "body" });
      expect(schema.safeParse({ ok: true }).success).toBe(false);
    }
    expect(commentResponseSchema.parse({ ok: true, data: { commentId: "comment", inputEcho: "PRIVATE" } }))
      .toEqual({ ok: true, data: { commentId: "comment" } });
    expect(householdNoteResponseSchema.parse({ ok: true, data: { noteId: "note", inputEcho: "PRIVATE" } }))
      .toEqual({ ok: true, data: { noteId: "note" } });
    expect(completePhotoResponseSchema.parse({ ok: true, data: { photoId: "photo", position: 0, storageKey: "PRIVATE" } }))
      .toEqual({ ok: true, data: { photoId: "photo", position: 0 } });
    expect(completePhotoResponseSchema.safeParse({ ok: true, data: { photoId: "photo", position: -1 } }).success).toBe(false);
    expect(deletePhotoResponseSchema.parse({ ok: true, data: { photoId: "photo", storageKey: "PRIVATE" } }))
      .toEqual({ ok: true, data: { photoId: "photo" } });
    expect(factsCheckResponseSchema.parse({ ok: true, data: { scheduled: true, providerStatus: "PRIVATE" } })).toEqual({ ok: true, data: { scheduled: true } });
    expect(factsCheckResponseSchema.parse({ ok: true, data: { scheduled: false } })).toEqual({ ok: true, data: { scheduled: false } });
    for (const scheduled of [undefined, null, "true", 1]) {
      expect(factsCheckResponseSchema.safeParse({ ok: true, data: { scheduled } }).success).toBe(false);
    }
  });

  it("guards every exported detail handler before authentication, body access or actor-header trust", async () => {
    const f = await apiFixture();
    for (const endpoint of await endpoints()) {
      const forbiddenHeaders: (Record<string, string> | null)[] = [null, { "X-Realti-App": "" },
        { "X-Realti-App": "   " }, { origin: "http://localhost:3000" }, { origin: "null" }];
      for (const headers of forbiddenHeaders) {
        const input = request(f, endpoint, "buyer", endpoint.method === "GET" ? undefined : "{", headers ?? {});
        if (headers === null) input.headers.delete("X-Realti-App");
        const body = vi.spyOn(input, "body", "get");
        const response = await endpoint.handler(input, context(f, endpoint));
        expect(response.status, endpoint.name).toBe(403);
        expect(await response.json()).toEqual({ ok: false, code: "forbidden" });
        // Without the header this outside-v1 route retains its browser branch;
        // native no-store applies when the native branch is selected.
        if (endpoint.name !== "token" || headers !== null) expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
      const input = request(f, endpoint, "anonymous", endpoint.method === "GET" ? undefined : "{", {
        "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer",
      });
      const body = vi.spyOn(input, "body", "get");
      const response = await endpoint.handler(input, context(f, endpoint));
      expect(response.status, endpoint.name).toBe(401);
      expect(await response.json()).toEqual({ ok: false, code: "unauthenticated" });
      expect(body).not.toHaveBeenCalled(); body.mockRestore();
    }
  });

  it("uses the Request cookie rather than ambient sessions or forged buyer identity", async () => {
    const f = await apiFixture(), api = await endpoints();
    const vote = api.find(route => route.name === "setVote")!;
    const response = await vote.handler(request(f, vote, "partner", JSON.stringify({ vote: "maybe", note: "Partner's choice" }), {
      "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer",
    }), context(f, vote));
    expect(response.status).toBe(200);
    expect(await f.db.select({ userId: votes.userId, vote: votes.vote, note: votes.note }).from(votes))
      .toEqual([{ userId: f.actors.partner.userId, vote: "maybe", note: "Partner's choice" }]);
    const detail = api.find(route => route.name === "detail")!;
    const raw = await (await detail.handler(request(f, detail, "partner"), context(f, detail))).json();
    expect(raw.data.viewer).toMatchObject({ userId: f.actors.partner.userId, role: "partner" });
    expect(raw.data.verdict.myVote).toEqual({ vote: "maybe", note: "Partner's choice" });
  });

  it("admits current home scope before malformed bodies and hides household notes from non-household roles", async () => {
    const f = await apiFixture();
    for (const endpoint of (await endpoints()).filter(route => route.name !== "token")) {
      for (const role of ["removed", "nonmember"] as const) {
        const input = request(f, endpoint, role, endpoint.method === "GET" ? undefined : "{");
        const body = vi.spyOn(input, "body", "get");
        const response = await endpoint.handler(input, context(f, endpoint));
        expect(response.status, `${endpoint.name}/${role}`).toBe(404);
        expect(await response.json()).toEqual({ ok: false, code: "not_found" });
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
      if (!["note", "editNote", "deleteNote", "completePhoto"].includes(endpoint.name)) continue;
      for (const role of ["family", "realtor"] as const) {
        const input = request(f, endpoint, role, "{"), body = vi.spyOn(input, "body", "get");
        const response = await endpoint.handler(input, context(f, endpoint));
        const photo = endpoint.name === "completePhoto";
        expect(response.status).toBe(photo ? 403 : 404);
        expect(await response.json()).toEqual({ ok: false, code: photo ? "forbidden" : "not_found" });
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
    }
  });

  it("counts actual streamed UTF-8 bytes at 64 KiB independently of Content-Length", async () => {
    const f = await apiFixture();
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    for (const endpoint of (await endpoints()).filter(route => ["setVote", "comment", "note", "token"].includes(route.name))) {
      const json = endpoint.name === "setVote" ? JSON.stringify({ vote: "yes", note: "Public ✨ choice" })
        : endpoint.name === "token" ? payload(f, endpoint)! : JSON.stringify({ body: "Public ✨ text" });
      const exact = json + " ".repeat(65536 - Buffer.byteLength(json));
      const blocked = await endpoint.handler(request(f, endpoint, "buyer", exact + " ", { "content-length": "1" }), context(f, endpoint));
      expect(blocked.status, endpoint.name).toBe(400);
      expect(await blocked.text()).not.toContain("Public");
      const allowed = await endpoint.handler(request(f, endpoint, "buyer", exact, { "content-length": "999999" }), context(f, endpoint));
      expect(allowed.status, endpoint.name).toBe(200);
      expect(allowed.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("accepts Next zero-byte streams for all bodyless commands and rejects positive bytes without mutation", async () => {
    const f = await apiFixture(), ids = await resources(f);
    setBlobStoreForTests(createMemoryBlobStore());
    expect((await setVote(f.actors.buyer.userId, f.searchId, f.homeId, { vote: "yes" })).ok).toBe(true);
    const snapshot = async () => ({ votes: await f.db.select().from(votes), comments: await f.db.select().from(comments),
      notes: await f.db.select().from(householdNotes), photos: await f.db.select().from(photos) });
    for (const endpoint of (await endpoints()).filter(route => route.method === "DELETE" || route.name === "checkFacts")) {
      const before = await snapshot();
      for (const body of ["{}", " ", "null"]) {
        const response = await endpoint.handler(request(f, endpoint, "buyer", body), context(f, endpoint, ids));
        expect(response.status, endpoint.name).toBe(400);
        expect(await response.json()).toEqual({ ok: false, code: "validation" });
        expect(await snapshot()).toEqual(before);
      }
      const input = request(f, endpoint);
      expect(input.body, endpoint.name).not.toBeNull();
      const response = await endpoint.handler(input, context(f, endpoint, ids));
      expect(response.status, endpoint.name).toBe(200);
      const raw = await response.json();
      expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
      expect(raw.ok).toBe(true);
      if (endpoint.name === "checkFacts") expect(raw.data).toEqual({ scheduled: true });
    }
    expect(await f.db.select().from(votes)).toEqual([]);
    expect((await f.db.select().from(comments))[0].deletedAt).not.toBeNull();
    expect(await f.db.select().from(householdNotes)).toEqual([]);
    expect(await f.db.select().from(photos)).toEqual([]);
  });

  it("keeps active erasure fences effective for every handler even when rollout flags are false", async () => {
    const f = await apiFixture(), ids = await resources(f);
    vi.stubEnv("TRUST_DELETION_ENABLED", "false"); vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    const snapshot = async () => ({ comments: await f.db.select().from(comments), notes: await f.db.select().from(householdNotes),
      photos: await f.db.select().from(photos), uploads: await f.db.select().from(photoUploads), votes: await f.db.select().from(votes) });
    const before = await snapshot();
    for (const endpoint of await endpoints()) {
      const response = await endpoint.handler(request(f, endpoint, "buyer", payload(f, endpoint)), context(f, endpoint, ids));
      expect(response.status, endpoint.name).toBe(404);
      expect(await response.json()).toEqual({ ok: false, code: "not_found" });
      expect(await snapshot()).toEqual(before);
    }
  });

  it("checks raw role-visible output before schema parsing can strip private fields", async () => {
    const f = await apiFixture(); await resources(f);
    await f.db.update(user).set({ name: null, email: "EMAIL_LOCAL_CANARY_99C@example.invalid" }).where(eq(user.id, f.actors.buyer.userId));
    const detail = (await endpoints()).find(route => route.name === "detail")!;
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("GET_MUST_BE_PASSIVE"));
    for (const role of ["buyer", "partner", "realtor", "family"] as const) {
      const response = await detail.handler(request(f, detail, role), context(f, detail));
      expect(response.status, role).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const raw = await response.json(), wire = JSON.stringify(raw);
      expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
      expect(wire).not.toMatch(/EMAIL_LOCAL_CANARY_99C|@example|PRIVATE_PHOTO_STORAGE_KEY|storageKey|sourceListingId|fieldProvenance|offerHistory/);
      expect(raw.data.home.added.name).toBe(role === "buyer" ? "you" : "Member");
      expect(raw.data.comments[0]).toMatchObject({ author: "Member", body: "Public comment" });
      if (role === "family" || role === "realtor") {
        expect(Object.hasOwn(raw.data, "householdNotes")).toBe(false);
        expect(wire).not.toContain("Private household text");
      } else expect(raw.data.householdNotes[0].body).toBe("Private household text");
      if (role === "family") expect(Object.hasOwn(raw.data, "offer")).toBe(false);
      expect(homeDetailResponseSchema.safeParse(raw).success).toBe(true);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts future view enums and unknown fields while dropping unknown actions and rejecting malformed known data", async () => {
    const f = await apiFixture(), detail = (await endpoints()).find(route => route.name === "detail")!;
    const raw = await (await detail.handler(request(f, detail), context(f, detail))).json();
    const future = structuredClone(raw);
    future.futureEnvelope = "ignored"; future.data.futureRoot = "ignored";
    future.data.viewer.role = "future-role"; future.data.viewer.futureName = "ignored";
    future.data.home.source = "future-listing"; future.data.home.status = "future-status";
    future.data.home.futureMetadata = "ignored";
    future.data.actions.push({ key: "future-action", href: "/future" });
    future.data.actions[0].futureMetadata = true;
    const parsed = homeDetailResponseSchema.parse(future);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.viewer.role).toBe("future-role");
    expect(parsed.data.home.source).toBe("future-listing");
    expect(parsed.data.home.status).toBe("future-status");
    expect(parsed.data.actions.map(action => action.key)).toEqual(raw.data.actions.map((action: { key: string }) => action.key));
    expect(JSON.stringify(parsed)).not.toMatch(/futureEnvelope|futureRoot|futureName|futureMetadata|future-action/);
    for (const corrupt of [
      (data: typeof raw.data) => { data.actions[0].href = 7; },
      (data: typeof raw.data) => { data.verdict.tally.yes = -1; },
      (data: typeof raw.data) => { data.allSearches = "yes"; },
      (data: typeof raw.data) => { data.home.added.createdAt = "yesterday"; },
    ]) {
      const malformed = structuredClone(raw); corrupt(malformed.data);
      expect(homeDetailResponseSchema.safeParse(malformed).success).toBe(false);
    }
  });
});
