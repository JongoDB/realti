import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentsCopy } from "../../lib/copy/documents";
import { createMemoryDocumentStore, setDocumentStoreForTests } from "../../lib/documents/store";
import { authorizeDocumentToken, prepareDocumentUpload, recordDocumentUploadCompleted } from "../../lib/documents/uploads";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { textPdf } from "./pdf-fixtures";

// docs/specs/documents.md § Direct upload and verification, step 4: POST /api/documents/complete.
const session = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("../../lib/auth", async importOriginal => ({ ...await importOriginal<typeof import("../../lib/auth")>(), getSession: async () => session.user ? { user: session.user } : null }));
const origin = "http://127.0.0.1:3000";

describe("docs/specs/documents.md · POST /api/documents/complete", () => {
  let f: Awaited<ReturnType<typeof commandFixture>>;
  let store: ReturnType<typeof createMemoryDocumentStore>;
  beforeEach(async () => {
    await resetApp();
    f = await commandFixture();
    store = createMemoryDocumentStore();
    setDocumentStoreForTests(store);
    vi.stubEnv("DOCS_UPLOADS_ENABLED", "true");
    vi.stubEnv("BETTER_AUTH_URL", origin);
    session.user = { id: f.people.buyer };
  });
  async function post(body: unknown, headers: Record<string, string> = { origin }) {
    const { POST } = await import("../../app/api/documents/complete/route");
    return POST(new Request(`${origin}/api/documents/complete`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
  }
  async function uploaded(bytes: Uint8Array, category = "disclosure") {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, { category, title: "Doc", declaredSize: bytes.byteLength, confirmed: true });
    if (!prepared.ok) throw new Error(prepared.code);
    const payload = JSON.stringify({ uploadId: prepared.uploadId });
    await authorizeDocumentToken(f.people.buyer, prepared.pathname, payload, false);
    await store.put(prepared.pathname, bytes);
    await recordDocumentUploadCompleted({ pathname: prepared.pathname, tokenPayload: payload });
    return prepared;
  }

  it("publishes for the uploader and returns the refusal copy otherwise", async () => {
    const good = await uploaded(textPdf([["Seller disclosure"]]));
    const ok = await post({ searchId: f.search.id, uploadId: good.uploadId });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(await ok.json()).toMatchObject({ ok: true, documentId: good.documentId, outcome: "available" });
    const bad = await uploaded(textPdf([["Form 1040 U.S. Individual Income Tax Return 2025", "Filing status: Single", "Your first name"]]));
    const refused = await post({ searchId: f.search.id, uploadId: bad.uploadId });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ ok: false, code: "rejected", reason: "underwriting", message: documentsCopy.refusal.underwriting });
  });

  it("refuses another origin, no session and a malformed body", async () => {
    const good = await uploaded(textPdf([["Seller disclosure"]]));
    expect((await post({ searchId: f.search.id, uploadId: good.uploadId }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ searchId: f.search.id }, { origin })).status).toBe(400);
    session.user = null;
    expect((await post({ searchId: f.search.id, uploadId: good.uploadId })).status).toBe(401);
  });
});
