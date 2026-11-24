import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { dataRightsCleanupObjects } from "../db/schema";
import type { DomainTx } from "../plans/commands";

// This boundary must not release SQL/parameters containing private locators to
// actions or framework telemetry, including uncertain registration commits.
export async function withPhotoObjectIntent<T>(kind: "photo" | "photo_upload", work: (tx: DomainTx) => Promise<T>): Promise<T> {
  try { return await getDb().transaction(work); }
  catch { throw new Error(kind === "photo" ? "photo_output_registration_failed" : "photo_upload_registration_failed"); }
}

// Caller holds actor/search admission. Persist before PUT. The conservative
// one-hour window keeps a future sweeper from racing an admitted late write.
export async function registerPhotoOutput(tx: DomainTx, input: { photoId: string; searchId: string; locator: string }) {
  await tx.insert(dataRightsCleanupObjects).values({
    id: input.photoId,
    objectId: input.photoId,
    providerKind: "photo",
    requestId: null,
    searchIdSnapshot: input.searchId,
    locator: input.locator,
    earliestSafeDelete: sql`clock_timestamp() + interval '1 hour'`,
  });
}

// Raw uploads can still accept token-authorized bytes after immediate deletion.
// Persist the locator before deleting bookkeeping and retain it even if that
// best-effort deletion succeeds. Future disposal must respect this window.
export async function registerRawPhotoUpload(tx: DomainTx, input: { uploadId: string; searchId: string; locator: string }) {
  await tx.insert(dataRightsCleanupObjects).values({
    id: input.uploadId,
    objectId: input.uploadId,
    providerKind: "photo_upload",
    requestId: null,
    searchIdSnapshot: input.searchId,
    locator: input.locator,
    earliestSafeDelete: sql`clock_timestamp() + interval '1 hour'`,
  }).onConflictDoUpdate({
    target: [dataRightsCleanupObjects.searchIdSnapshot, dataRightsCleanupObjects.providerKind, dataRightsCleanupObjects.objectId],
    set: { earliestSafeDelete: sql`greatest(${dataRightsCleanupObjects.earliestSafeDelete}, clock_timestamp() + interval '1 hour')` },
  });
}

// Only successful publication may hand off this unscoped intent to the photos
// row. The caller commits this deletion with photo insertion/upload completion.
export async function handoffPhotoOutput(tx: DomainTx, photoId: string, searchId: string) {
  await tx.delete(dataRightsCleanupObjects).where(and(
    eq(dataRightsCleanupObjects.id, photoId),
    eq(dataRightsCleanupObjects.objectId, photoId),
    eq(dataRightsCleanupObjects.searchIdSnapshot, searchId),
    eq(dataRightsCleanupObjects.providerKind, "photo"),
    isNull(dataRightsCleanupObjects.requestId),
  ));
}
