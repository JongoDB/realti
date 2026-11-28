import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentObjects, documentStorageReservations, documentUploads, documents } from "../../lib/db/schema";
import { createDocument } from "../../lib/documents/commands";
import { readVerifiedDocument } from "../../lib/documents/files";
import { createMemoryDocumentStore, setDocumentStoreForTests } from "../../lib/documents/store";
import { authorizeDocumentToken, prepareDocumentUpload, recordDocumentUploadCompleted } from "../../lib/documents/uploads";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

// docs/specs/documents.md § Upload and refusal › Direct upload and verification (RLT-60a-1).
const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const confirmed = { category: "buyer_agreement", title: "Buyer agreement", declaredSize: pdf.byteLength, confirmed: true } as const;

describe("docs/specs/documents.md", () => {
  let f: Awaited<ReturnType<typeof commandFixture>>;
  let store: ReturnType<typeof createMemoryDocumentStore>;
  beforeEach(async () => {
    await resetApp();
    f = await commandFixture();
    store = createMemoryDocumentStore();
    setDocumentStoreForTests(store);
    vi.stubEnv("DOCS_UPLOADS_ENABLED", "true");
  });

  it("Completed upload is unreadable until server verification", async () => {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed);
    if (!prepared.ok) throw new Error(prepared.code);
    expect(prepared.pathname).toBe(`documents/${prepared.documentId}/${prepared.uploadId}.pdf`);
    const token = await authorizeDocumentToken(f.people.buyer, prepared.pathname, JSON.stringify({ uploadId: prepared.uploadId }), false);
    expect(token).toMatchObject({ ok: true, options: { allowedContentTypes: ["application/pdf"], maximumSizeInBytes: pdf.byteLength, addRandomSuffix: false, allowOverwrite: false } });

    // The browser puts the bytes straight into the store, and the provider's signed callback arrives.
    await store.put(prepared.pathname, pdf);
    await recordDocumentUploadCompleted({ pathname: prepared.pathname, tokenPayload: JSON.stringify({ uploadId: prepared.uploadId }) });
    const [intent] = await f.db.select().from(documentUploads).where(eq(documentUploads.id, prepared.uploadId));
    expect(intent.state).toBe("uploaded");
    // The bytes are recorded as a quarantined object, which outlives the intent for disposal.
    expect(await f.db.select({ locator: documentObjects.locator, state: documentObjects.state, sha256: documentObjects.sha256 }).from(documentObjects))
      .toEqual([{ locator: prepared.pathname, state: "quarantined", sha256: null }]);

    // Nothing is published: no storage metadata on the Document, and no read for anyone.
    const [doc] = await f.db.select().from(documents).where(eq(documents.id, prepared.documentId));
    expect([doc.storageRef, doc.mimeType, doc.byteSize, doc.contentSha256]).toEqual([null, null, null, null]);
    for (const actor of [f.people.buyer, f.people.partner]) {
      expect(await readVerifiedDocument(actor, f.search.id, prepared.documentId, { expectedDealId: null })).toEqual({ ok: false, code: "unavailable" });
    }
    expect(await readVerifiedDocument(f.people.family, f.search.id, prepared.documentId, { expectedDealId: null })).toEqual({ ok: false, code: "not_found" });
  });

  it("issues one PDF-only token for the exact path, only to the intent's owner, before it expires", async () => {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed);
    if (!prepared.ok) throw new Error(prepared.code);
    const payload = JSON.stringify({ uploadId: prepared.uploadId });
    expect(await authorizeDocumentToken(f.people.partner, prepared.pathname, payload, false)).toEqual({ ok: false, code: "not_found" });
    expect(await authorizeDocumentToken(f.people.buyer, `documents/${prepared.documentId}/${crypto.randomUUID()}.pdf`, payload, false)).toEqual({ ok: false, code: "not_found" });
    expect(await authorizeDocumentToken(f.people.buyer, prepared.pathname, payload, true)).toEqual({ ok: false, code: "multipart_refused" });
    expect(await authorizeDocumentToken(f.people.buyer, prepared.pathname, "not json", false)).toEqual({ ok: false, code: "validation" });
    expect(await authorizeDocumentToken(null, prepared.pathname, payload, false)).toEqual({ ok: false, code: "unauthenticated" });
    const first = await authorizeDocumentToken(f.people.buyer, prepared.pathname, payload, false);
    expect(first).toMatchObject({ ok: true });
    if (first.ok) expect(first.options.validUntil - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(await authorizeDocumentToken(f.people.buyer, prepared.pathname, payload, false)).toEqual({ ok: false, code: "not_found" });

    const late = await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed);
    if (!late.ok) throw new Error(late.code);
    await f.db.update(documentUploads).set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) }).where(eq(documentUploads.id, late.uploadId));
    expect(await authorizeDocumentToken(f.people.buyer, late.pathname, JSON.stringify({ uploadId: late.uploadId }), false)).toEqual({ ok: false, code: "not_found" });
  });

  it("a forged or mismatched completion callback changes nothing, and a duplicate is harmless", async () => {
    const prepared = await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed);
    if (!prepared.ok) throw new Error(prepared.code);
    const payload = JSON.stringify({ uploadId: prepared.uploadId });
    // Before a token was issued, and for another path, the callback is ignored.
    await recordDocumentUploadCompleted({ pathname: prepared.pathname, tokenPayload: payload });
    expect((await f.db.select().from(documentUploads))[0].state).toBe("prepared");
    await authorizeDocumentToken(f.people.buyer, prepared.pathname, payload, false);
    await recordDocumentUploadCompleted({ pathname: `documents/${prepared.documentId}/${crypto.randomUUID()}.pdf`, tokenPayload: payload });
    expect((await f.db.select().from(documentUploads))[0].state).toBe("token_issued");
    await recordDocumentUploadCompleted({ pathname: prepared.pathname, tokenPayload: payload });
    await recordDocumentUploadCompleted({ pathname: prepared.pathname, tokenPayload: payload });
    expect((await f.db.select().from(documentUploads))[0].state).toBe("uploaded");
  });

  it("refuses uploads that are off, unconfirmed, oversized, untitled or from roles that only read", async () => {
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, confirmed: false })).toEqual({ ok: false, code: "validation" });
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, declaredSize: 20 * 1024 * 1024 + 1 })).toEqual({ ok: false, code: "file_too_large" });
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, title: "" })).toEqual({ ok: false, code: "validation" });
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, category: "bank_statement" })).toEqual({ ok: false, code: "validation" });
    expect(await prepareDocumentUpload(f.people.family, f.search.id, confirmed)).toMatchObject({ ok: false });
    expect(await prepareDocumentUpload(f.people.agent, f.search.id, confirmed)).toMatchObject({ ok: false });
    expect(await prepareDocumentUpload(f.people.partner, f.search.id, confirmed)).toMatchObject({ ok: true });
    vi.stubEnv("DOCS_UPLOADS_ENABLED", "false");
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed)).toEqual({ ok: false, code: "uploads_off" });
  });

  it("reserves the declared size first and refuses past the Plan's 128 MiB or 100 Documents", async () => {
    const big = 20 * 1024 * 1024;
    for (let n = 0; n < 6; n++) {
      expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, declaredSize: big })).toMatchObject({ ok: true });
      // Bytes arrived for each, so their reservations hold.
      await f.db.update(documentUploads).set({ state: "uploaded" });
    }
    // 6 × 20 MiB = 120 MiB reserved; another 20 MiB would pass 128 MiB.
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, declaredSize: big })).toEqual({ ok: false, code: "plan_storage_full" });
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, declaredSize: 8 * 1024 * 1024 })).toMatchObject({ ok: true });
    const reservations = await f.db.select().from(documentStorageReservations);
    expect(reservations.reduce((sum, row) => sum + row.storageBytes, 0)).toBe(6 * big + 8 * 1024 * 1024);
    expect(reservations.every(row => row.operation === "upload" && row.advancedOps === 1 && row.outcome === "reserved")).toBe(true);
  });

  it("no command accepts client writes to storage or verification fields", async () => {
    expect(await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "Faked", storageRef: "documents/fake.pdf" })).toEqual({ ok: false, code: "validation" });
    expect(await createDocument(f.people.buyer, f.search.id, { type: "buyer_agreement", title: "Faked", contentSha256: "a".repeat(64) })).toEqual({ ok: false, code: "validation" });
  });

  it("only an upload that never got a token is released by time; issued tokens hold until confirmed absent", async () => {
    const big = 20 * 1024 * 1024;
    const ledger = async () => (await f.db.select().from(documentStorageReservations)).length;
    for (let n = 0; n < 5; n++) expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, declaredSize: big })).toMatchObject({ ok: true });
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed)).toEqual({ ok: false, code: "plan_uploads_pending" });
    // Ten minutes pass and none got a token: nothing can have been written, so all five are released.
    await f.db.update(documentUploads).set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) });
    for (let n = 0; n < 5; n++) expect(await prepareDocumentUpload(f.people.buyer, f.search.id, { ...confirmed, declaredSize: big })).toMatchObject({ ok: true });
    expect(await ledger()).toBe(10);
    // Tokens issued long ago, never confirmed: the bytes may exist, so they keep holding capacity
    // (5 × 20 MiB + 20 MiB more would pass 128 MiB) and the uploader can't start more.
    await f.db.update(documentUploads).set({ state: "token_issued", tokenIssuedAt: new Date(Date.now() - 60 * 60 * 1000), tokenExpiresAt: new Date(Date.now() - 50 * 60 * 1000) })
      .where(eq(documentUploads.state, "prepared"));
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed)).toEqual({ ok: false, code: "uploads_unconfirmed" });
    expect(await prepareDocumentUpload(f.people.partner, f.search.id, { ...confirmed, declaredSize: 2 * big })).toMatchObject({ ok: false });
    expect(await prepareDocumentUpload(f.people.partner, f.search.id, { ...confirmed, declaredSize: big - 1 })).toMatchObject({ ok: false, code: "plan_storage_full" });
  });

  it("the 30-day operations budget counts every upload that got a token, whatever happened next", async () => {
    const { docsCaps } = await import("../../lib/documents/caps");
    // Fill the budget with uploads that got tokens and then failed: they still used operations.
    const plan = (await f.db.select().from(documentUploads)).length;
    expect(plan).toBe(0);
    const rows = Array.from({ length: docsCaps.advancedOps }, () => ({ id: crypto.randomUUID(), operation: "upload", mutationId: crypto.randomUUID(), storageBytes: 0, advancedOps: 1, outcome: "failed" }));
    await f.db.insert(documentStorageReservations).values(rows);
    expect(await prepareDocumentUpload(f.people.buyer, f.search.id, confirmed)).toEqual({ ok: false, code: "file_service_unavailable" });
  });

});
