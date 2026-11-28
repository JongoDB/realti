import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client";
import { documentFiles, documentObjects } from "../db/schema";
import { documentAccess } from "../deals/access";
import { denied } from "../deals/context";
import { getDocumentStore } from "./store";

// docs/specs/documents.md § Serving and the DEAL interface. The one guarded read entry: it requires
// CORE read access, the exact scope, and a published, verified, unblocked file. In 60a-1 nothing
// can be published yet, so every Document reads as unavailable; 60a-2 adds verification and 60a-3
// streaming, page text and Deal copies on top of this guard.
export type VerifiedDocument = {
  ok: true; documentId: string; type: string; sha256: string; byteSize: number; pageCount: number; verifiedAt: Date;
  openBytes(): Promise<Uint8Array>;
};

export async function readVerifiedDocument(
  actorUserId: string | null,
  searchId: string,
  documentId: string,
  expected: { expectedDealId: string | null; expectedType?: string; expectedSha256?: string },
): Promise<VerifiedDocument | { ok: false; code: "unauthenticated" | "not_found" | "forbidden" | "unavailable" }> {
  const found = await getDb().transaction(async tx => {
    const access = await documentAccess(tx, actorUserId, searchId, documentId, "read");
    if (!access.ok) return access;
    const doc = access.document;
    if (doc.dealId !== expected.expectedDealId || (expected.expectedType && doc.type !== expected.expectedType)) return denied("not_found");
    const [file] = await tx.select({ file: documentFiles, object: documentObjects }).from(documentFiles)
      .innerJoin(documentObjects, eq(documentObjects.id, documentFiles.objectId))
      .where(and(eq(documentFiles.documentId, documentId), isNull(documentFiles.blockedAt), eq(documentObjects.state, "available")));
    // A Document's four storage fields are written only at publication, and must agree with its object.
    if (!file || !doc.storageRef || doc.storageRef !== file.object.locator || doc.contentSha256 !== file.object.sha256
      || !file.object.sha256 || !file.object.byteSize || !file.object.pageCount || !file.object.verifiedAt) return { ok: false as const, code: "unavailable" as const };
    if (expected.expectedSha256 && expected.expectedSha256 !== file.object.sha256) return { ok: false as const, code: "unavailable" as const };
    return { ok: true as const, doc, object: file.object };
  });
  if (!found.ok) return found;
  const { doc, object } = found;
  return {
    ok: true, documentId: doc.id, type: doc.type, sha256: object.sha256!, byteSize: object.byteSize!, pageCount: object.pageCount!, verifiedAt: object.verifiedAt!,
    async openBytes() {
      const read = await getDocumentStore().read(object.locator);
      if (!read || read.byteSize !== object.byteSize) throw new Error("document_unavailable");
      return read.body;
    },
  };
}
