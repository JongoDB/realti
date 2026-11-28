import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { getPayloadFromClientToken } from "@vercel/blob/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentUploads } from "../../lib/db/schema";
import { createMemoryDocumentStore, setDocumentStoreForTests } from "../../lib/documents/store";
import { prepareDocumentUpload } from "../../lib/documents/uploads";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

// docs/specs/documents.md § Direct upload and verification, steps 2–3: the real handleUpload, with a
// fake store token. Token signing and callback verification are local HMACs; nothing leaves the process.
const session = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("../../lib/auth", async importOriginal => ({ ...await importOriginal<typeof import("../../lib/auth")>(), getSession: async () => session.user ? { user: session.user } : null }));
const storeToken = "vercel_blob_rw_teststore0001_" + "s".repeat(30);
const origin = "http://127.0.0.1:3000";

async function post(body: unknown, headers: Record<string, string> = {}) {
  const { POST } = await import("../../app/api/documents/upload/route");
  const raw = JSON.stringify(body);
  return POST(new Request(`${origin}/api/documents/upload`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw }));
}
const tokenRequest = (pathname: string, uploadId: string, multipart = false) => ({ type: "blob.generate-client-token", payload: { pathname, multipart, clientPayload: JSON.stringify({ uploadId }) } });

describe("docs/specs/documents.md · POST /api/documents/upload", () => {
  let f: Awaited<ReturnType<typeof commandFixture>>;
  beforeEach(async () => {
    await resetApp();
    f = await commandFixture();
    setDocumentStoreForTests(createMemoryDocumentStore());
    vi.stubEnv("DOCS_UPLOADS_ENABLED", "true");
    vi.stubEnv("DOCS_BLOB_READ_WRITE_TOKEN", storeToken);
    vi.stubEnv("BETTER_AUTH_URL", origin);
    session.user = { id: f.people.buyer };
  });

  it("issues a private-path, PDF-only, no-overwrite token capped at the reserved size, once", async () => {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, { category: "disclosure", title: "Seller disclosure", declaredSize: 1234, confirmed: true });
    if (!prepared.ok) throw new Error(prepared.code);
    const response = await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    const { clientToken } = await response.json() as { clientToken: string };
    expect(getPayloadFromClientToken(clientToken)).toMatchObject({
      pathname: prepared.pathname, allowedContentTypes: ["application/pdf"], maximumSizeInBytes: 1234, addRandomSuffix: false, allowOverwrite: false,
    });
    expect(clientToken).not.toContain(storeToken.split("_").at(-1)!);
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin })).status).toBe(404);
  });

  it("refuses another origin, no session, multipart, an unknown body and uploads switched off", async () => {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, { category: "disclosure", title: "Seller disclosure", declaredSize: 1234, confirmed: true });
    if (!prepared.ok) throw new Error(prepared.code);
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId))).status).toBe(403);
    session.user = null;
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin })).status).toBe(401);
    session.user = { id: f.people.buyer };
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId, true), { origin })).status).toBe(400);
    expect((await post({ type: "something-else" }, { origin })).status).toBe(400);
    vi.stubEnv("DOCS_UPLOADS_ENABLED", "false");
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin })).status).toBe(409);
    vi.stubEnv("DOCS_BLOB_READ_WRITE_TOKEN", "");
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin })).status).toBe(503);
    expect((await f.db.select().from(documentUploads))[0].state).toBe("prepared");
  });

  it("records only a correctly signed completion for the issued path", async () => {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, { category: "disclosure", title: "Seller disclosure", declaredSize: 1234, confirmed: true });
    if (!prepared.ok) throw new Error(prepared.code);
    expect((await post(tokenRequest(prepared.pathname, prepared.uploadId), { origin })).status).toBe(200);
    const completion = { type: "blob.upload-completed", payload: {
      blob: { pathname: prepared.pathname, url: "https://teststore0001.private.blob.vercel-storage.com/x", downloadUrl: "", contentType: "application/pdf", contentDisposition: "" },
      tokenPayload: JSON.stringify({ uploadId: prepared.uploadId }),
    } };
    const raw = JSON.stringify(completion);
    // No session is needed, but a forged signature is refused and records nothing.
    session.user = null;
    expect((await post(completion, { "x-vercel-signature": "0".repeat(64) })).status).toBe(400);
    expect((await f.db.select().from(documentUploads).where(eq(documentUploads.id, prepared.uploadId)))[0].state).toBe("token_issued");
    const signature = createHmac("sha256", storeToken).update(raw).digest("hex");
    expect((await post(completion, { "x-vercel-signature": signature })).status).toBe(200);
    expect((await f.db.select().from(documentUploads).where(eq(documentUploads.id, prepared.uploadId)))[0].state).toBe("uploaded");
  });
});
