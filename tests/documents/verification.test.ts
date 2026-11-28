import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentFiles, documentObjects, documentStorageReservations, documentUploads, documents, memberships } from "../../lib/db/schema";
import { readVerifiedDocument } from "../../lib/documents/files";
import { createMemoryDocumentStore, setDocumentStoreForTests } from "../../lib/documents/store";
import { authorizeDocumentToken, prepareDocumentUpload, recordDocumentUploadCompleted } from "../../lib/documents/uploads";
import { completeDocumentUpload, setVerifyHooksForTests } from "../../lib/documents/verify";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { textPdf } from "./pdf-fixtures";

// docs/specs/documents.md § Direct upload and verification, steps 4–5, and § Content checks and
// duplicates (RLT-60a-2). Synthetic PDFs only.
const disclosure = textPdf([["Seller disclosure statement", "Roof replaced 2019."]]);
const wire = textPdf([["Wire Instructions", "Beneficiary: Keystone Title LLC", "Routing number 031000053", "Account number 123456789"]]);

describe("docs/specs/documents.md · verification", () => {
  let f: Awaited<ReturnType<typeof commandFixture>>;
  let store: ReturnType<typeof createMemoryDocumentStore>;
  beforeEach(async () => {
    await resetApp();
    f = await commandFixture();
    store = createMemoryDocumentStore();
    setDocumentStoreForTests(store);
    vi.stubEnv("DOCS_UPLOADS_ENABLED", "true");
  });
  afterEach(() => setVerifyHooksForTests(null));

  // Prepare, issue the token, put the bytes, and (unless told not to) deliver the signed callback.
  async function upload(bytes: Uint8Array, options: { category?: string; title?: string; actor?: string; callback?: boolean; put?: boolean } = {}) {
    const actor = options.actor ?? f.people.buyer;
    const prepared = await prepareDocumentUpload(actor, f.search.id, { category: options.category ?? "disclosure", title: options.title ?? "Seller disclosure", declaredSize: bytes.byteLength, confirmed: true });
    if (!prepared.ok) throw new Error(prepared.code);
    const payload = JSON.stringify({ uploadId: prepared.uploadId });
    expect(await authorizeDocumentToken(actor, prepared.pathname, payload, false)).toMatchObject({ ok: true });
    if (options.put !== false) await store.put(prepared.pathname, bytes);
    if (options.callback !== false) await recordDocumentUploadCompleted({ pathname: prepared.pathname, tokenPayload: payload });
    return prepared;
  }

  it("Completed upload is unreadable until server verification, then publishes once", async () => {
    const prepared = await upload(disclosure);
    expect(await readVerifiedDocument(f.people.buyer, f.search.id, prepared.documentId, { expectedDealId: null })).toEqual({ ok: false, code: "unavailable" });
    const reads = vi.spyOn(store, "read");
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, prepared.uploadId)).toEqual({ ok: true, documentId: prepared.documentId, outcome: "available", textPdf: true });
    expect(reads).toHaveBeenCalledWith(prepared.pathname, { useCache: false });
    // The four CORE storage fields, the object and the file reference agree.
    const [doc] = await f.db.select().from(documents).where(eq(documents.id, prepared.documentId));
    const [object] = await f.db.select().from(documentObjects);
    expect(doc).toMatchObject({ storageRef: prepared.pathname, mimeType: "application/pdf", byteSize: BigInt(disclosure.byteLength), contentSha256: object.sha256 });
    expect(object).toMatchObject({ state: "available", pageCount: 1, byteSize: disclosure.byteLength, mimeType: "application/pdf" });
    expect(await f.db.select().from(documentFiles)).toMatchObject([{ documentId: prepared.documentId, objectId: object.id }]);
    const verified = await readVerifiedDocument(f.people.partner, f.search.id, prepared.documentId, { expectedDealId: null, expectedSha256: object.sha256! });
    if (!verified.ok) throw new Error(verified.code);
    expect(await verified.openBytes()).toEqual(disclosure);
    // A repeat returns the same result without reading again or changing attribution.
    reads.mockClear();
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, prepared.uploadId)).toEqual({ ok: true, documentId: prepared.documentId, outcome: "available", textPdf: true });
    expect(reads).not.toHaveBeenCalled();
  });

  it("refuses wire instructions and active content with the spec's copy codes, and never publishes them", async () => {
    const refused = await upload(wire, { category: "purchase_contract", title: "Contract" });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, refused.uploadId)).toEqual({ ok: false, code: "rejected", reason: "wire_instructions" });
    const [doc] = await f.db.select().from(documents).where(eq(documents.id, refused.documentId));
    expect(doc.storageRef).toBeNull();
    expect((await f.db.select().from(documentObjects))[0].state).toBe("disposal_pending");
    expect(await readVerifiedDocument(f.people.buyer, f.search.id, refused.documentId, { expectedDealId: null })).toEqual({ ok: false, code: "unavailable" });
    const active = await upload(textPdf([["Inspection"]], { catalogExtra: "/OpenAction << /S /JavaScript /JS (1) >>" }), { category: "inspection_report", title: "Inspection" });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, active.uploadId)).toEqual({ ok: false, code: "rejected", reason: "active_content" });
  });

  it("a missing callback is recoverable, and a read before the bytes arrive can be retried", async () => {
    const early = await upload(disclosure, { callback: false, put: false });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, early.uploadId)).toEqual({ ok: false, code: "not_ready" });
    expect((await f.db.select().from(documentUploads).where(eq(documentUploads.id, early.uploadId)))[0].state).toBe("token_issued");
    await store.put(early.pathname, disclosure);
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, early.uploadId)).toMatchObject({ ok: true, outcome: "available" });
  });

  it("deduplicates the same file in the same scope and category, and keeps the existing Document", async () => {
    const first = await upload(disclosure);
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, first.uploadId)).toMatchObject({ ok: true, outcome: "available" });
    const again = await upload(disclosure, { actor: f.people.partner, title: "Same file again" });
    expect(await completeDocumentUpload(f.people.partner, f.search.id, again.uploadId)).toEqual({ ok: true, documentId: first.documentId, outcome: "already_on_file", textPdf: true });
    const [placeholder] = await f.db.select().from(documents).where(eq(documents.id, again.documentId));
    expect(placeholder.deletedAt).not.toBeNull();
    const [kept] = await f.db.select().from(documents).where(eq(documents.id, first.documentId));
    expect(kept).toMatchObject({ title: "Seller disclosure", deletedAt: null });
    // The same bytes in another category are a separate file.
    const other = await upload(disclosure, { category: "inspection_report", title: "Inspection copy" });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, other.uploadId)).toMatchObject({ ok: true, outcome: "available", documentId: other.documentId });
  });

  it("a member removed, or a Document deleted, during the check can't publish", async () => {
    const removed = await upload(disclosure, { actor: f.people.partner });
    setVerifyHooksForTests({ beforePublish: async () => { await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.partner)); } });
    expect(await completeDocumentUpload(f.people.partner, f.search.id, removed.uploadId)).toMatchObject({ ok: false });
    expect((await f.db.select().from(documents).where(eq(documents.id, removed.documentId)))[0].storageRef).toBeNull();
    setVerifyHooksForTests(null);
    const deleted = await upload(disclosure, { title: "To delete" });
    setVerifyHooksForTests({ beforePublish: async () => { await f.db.update(documents).set({ deletedAt: new Date() }).where(eq(documents.id, deleted.documentId)); } });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, deleted.uploadId)).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(documentFiles)).toEqual([]);
  });

  it("a fresh lease blocks a second checker; a late checker whose lease was taken over can't publish", async () => {
    const prepared = await upload(disclosure);
    let inner: unknown;
    setVerifyHooksForTests({ beforePublish: async () => {
      // While the first check runs, its lease expires and a retry takes over.
      await f.db.update(documentUploads).set({ leaseUntil: new Date(Date.now() - 1000) }).where(eq(documentUploads.id, prepared.uploadId));
      setVerifyHooksForTests(null);
      inner = await completeDocumentUpload(f.people.buyer, f.search.id, prepared.uploadId);
    } });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, prepared.uploadId)).toEqual({ ok: false, code: "checking" });
    expect(inner).toMatchObject({ ok: true, outcome: "available" });
    expect(await f.db.select().from(documentFiles)).toHaveLength(1);
  });

  it("a declared size that doesn't match the bytes, and a textless scan", async () => {
    const short = await upload(disclosure, { put: false });
    await store.put(short.pathname, disclosure.subarray(0, disclosure.byteLength - 10));
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, short.uploadId)).toEqual({ ok: false, code: "rejected", reason: "size_mismatch" });
    const scan = await upload(textPdf([[]]), { title: "Scanned disclosure" });
    expect(await completeDocumentUpload(f.people.buyer, f.search.id, scan.uploadId)).toMatchObject({ ok: true, outcome: "available", textPdf: false });
  });

  it("charges the store-read leg once per verification attempt", async () => {
    const prepared = await upload(disclosure);
    await completeDocumentUpload(f.people.buyer, f.search.id, prepared.uploadId);
    const reads = (await f.db.select().from(documentStorageReservations)).filter(row => row.operation === "verify");
    expect(reads).toMatchObject([{ storeReadBytes: disclosure.byteLength, originTransferBytes: disclosure.byteLength, simpleOps: 1, outcome: "succeeded" }]);
  });
});
