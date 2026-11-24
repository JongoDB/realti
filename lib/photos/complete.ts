import { handoffPhotoOutput, registerPhotoOutput, registerRawPhotoUpload, withPhotoObjectIntent } from "../data-rights/upload-objects";
import { lockSearchFence } from "../data-rights/guards";
import { and, count, eq, isNull, lt, sql, type SQL } from "drizzle-orm";
import sharp from "sharp";
import { requireMember, type Role } from "../authz";
import { getDb } from "../db/client";
import { homes, photoUploads, photos } from "../db/schema";
import { logEvent } from "../log";
import { maxPhotoBytes } from "../limits";
import { getBlobStore } from "./blob-store";

export { maxPhotoBytes };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const photoSlots = 8;
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
// A 4MB file can expand far past a phone photo. Raise this only for a real upload that fails it.
const maxInputPixels = 100_000_000;

type PhotoInsertTx = { execute: (query: SQL) => Promise<unknown> };

let beforePhotoInsert: ((tx: PhotoInsertTx, position: number) => Promise<void>) | null = null;
let photoPositionAttempts = 0;

export function setBeforePhotoInsertForTests(hook: ((tx: PhotoInsertTx, position: number) => Promise<void>) | null) {
  beforePhotoInsert = hook;
}

export function resetPhotoPositionAttemptsForTests() {
  photoPositionAttempts = 0;
}

export function photoPositionAttemptsForTests() {
  return photoPositionAttempts;
}

function pgCode(error: unknown): string | null {
  if (typeof error !== "object" || !error) return null;
  const record = error as { code?: unknown; cause?: unknown; message?: unknown };
  if (typeof record.code === "string" && /^[0-9]{5}$/.test(record.code)) return record.code;
  if (record.cause) {
    const nested = pgCode(record.cause);
    if (nested) return nested;
  }
  const message = typeof record.message === "string" ? record.message : "";
  if (message.includes("duplicate key")) return "23505";
  if (message.includes("violates check")) return "23514";
  return null;
}

export async function bestEffortDelete(key: string) {
  try {
    await getBlobStore().delete(key);
  } catch (error) {
    await logEvent({ error, level: "error", msg: "blob delete failed", event: "blob.failed" });
  }
}

async function memberHome(actorUserId: string | null, searchId: string, homeId: string, allowed?: readonly Role[]) {
  const access = await requireMember(actorUserId, searchId, allowed);
  if (!access.ok) return access;
  if (!uuidPattern.test(homeId)) return { ok: false as const, code: "not_found" as const };
  const [home] = await getDb()
    .select()
    .from(homes)
    .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId)));
  if (!home) return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, access, home };
}

function looksLikeSvg(body: Uint8Array) {
  const head = Buffer.from(body.subarray(0, 512)).toString("utf8").trim().toLowerCase();
  return head.startsWith("<svg") || head.startsWith("<?xml") || head.startsWith("<!doctype svg");
}

async function dropUpload(actorId: string, searchId: string, uploadId: string, storageKey: string) {
  const removed = await withPhotoObjectIntent("photo_upload", async tx => {
    if (!await lockSearchFence(tx, actorId, searchId)) return false;
    await registerRawPhotoUpload(tx, { uploadId, searchId, locator: storageKey });
    await tx.delete(photoUploads).where(eq(photoUploads.id, uploadId));
    return true;
  });
  if (removed) await bestEffortDelete(storageKey);
}

function smallestFree(used: Set<number>) {
  for (let position = 0; position < photoSlots; position += 1) {
    if (!used.has(position)) return position;
  }
  return null;
}

export async function preparePhoto(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  input: { contentType: string; byteSize: number },
) {
  const loaded = await memberHome(actorUserId, searchId, homeId, ["buyer", "partner"]);
  if (!loaded.ok) return loaded;
  if (!allowedTypes.has(input.contentType)) return { ok: false as const, code: "photo_type" as const };
  if (!Number.isInteger(input.byteSize) || input.byteSize < 1 || input.byteSize > maxPhotoBytes) {
    return { ok: false as const, code: "photo_too_large" as const };
  }
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  const prepared = await withPhotoObjectIntent("photo_upload", async (tx) => {
    if (!await lockSearchFence(tx, loaded.access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('photo-cap'), hashtext(${homeId}))`);
    const stale = await tx
      .select()
      .from(photoUploads)
      .where(
        and(eq(photoUploads.homeId, homeId), isNull(photoUploads.completedAt), lt(photoUploads.createdAt, cutoff)),
      );
    if (stale.length > 0) {
      for (const upload of stale) await registerRawPhotoUpload(tx, { uploadId: upload.id, searchId, locator: upload.storageKey });
      await tx.delete(photoUploads).where(
        and(eq(photoUploads.homeId, homeId), isNull(photoUploads.completedAt), lt(photoUploads.createdAt, cutoff)),
      );
    }
    const [ready] = await tx.select({ n: count() }).from(photos).where(eq(photos.homeId, homeId));
    const [open] = await tx
      .select({ n: count() })
      .from(photoUploads)
      .where(and(eq(photoUploads.homeId, homeId), isNull(photoUploads.completedAt)));
    if (Number(ready?.n ?? 0) + Number(open?.n ?? 0) >= photoSlots) {
      return { ok: false as const, code: "photo_cap" as const, staleKeys: stale.map((row) => row.storageKey) };
    }
    const uploadId = crypto.randomUUID();
    const storageKey = `homes/${homeId}/${uploadId}`;
    await tx.insert(photoUploads).values({
      id: uploadId,
      homeId,
      uploadedByUserId: loaded.access.userId,
      storageKey,
      declaredContentType: input.contentType,
      declaredByteSize: input.byteSize,
    });
    return {
      ok: true as const,
      uploadId,
      storageKey,
      staleKeys: stale.map((row) => row.storageKey),
    };
  });
  for (const key of (prepared.staleKeys ?? [])) await bestEffortDelete(key);
  if (!prepared.ok) return { ok: false as const, code: prepared.code };
  return { ok: true as const, uploadId: prepared.uploadId, storageKey: prepared.storageKey };
}

export async function completePhoto(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  storageKey: string,
) {
  const loaded = await memberHome(actorUserId, searchId, homeId, ["buyer", "partner"]);
  if (!loaded.ok) return loaded;
  const keyPattern = new RegExp(`^homes/${homeId}/${uuidPattern.source.slice(1, -1)}$`, "i");
  if (!keyPattern.test(storageKey)) return { ok: false as const, code: "validation" as const };
  const [upload] = await getDb()
    .select()
    .from(photoUploads)
    .where(
      and(eq(photoUploads.homeId, homeId), eq(photoUploads.storageKey, storageKey), isNull(photoUploads.completedAt)),
    );
  if (!upload) return { ok: false as const, code: "validation" as const };
  if (loaded.access.role !== "buyer" && upload.uploadedByUserId !== loaded.access.userId) {
    return { ok: false as const, code: "forbidden" as const };
  }
  const blob = await getBlobStore().read(storageKey);
  if (!blob) return { ok: false as const, code: "validation" as const };
  if (blob.byteSize > maxPhotoBytes || blob.body.byteLength > maxPhotoBytes) {
    await dropUpload(loaded.access.userId, searchId, upload.id, storageKey);
    return { ok: false as const, code: "photo_too_large" as const };
  }
  if (looksLikeSvg(blob.body)) {
    await dropUpload(loaded.access.userId, searchId, upload.id, storageKey);
    return { ok: false as const, code: "photo_type" as const };
  }
  let webp: Buffer;
  try {
    const image = sharp(blob.body, { failOn: "error", limitInputPixels: maxInputPixels });
    const meta = await image.metadata();
    // A comment before <svg still decodes as SVG. Rasterizing it would store a ready photo.
    if (meta.format === "svg") {
      await dropUpload(loaded.access.userId, searchId, upload.id, storageKey);
      return { ok: false as const, code: "photo_type" as const };
    }
    webp = await image.rotate().webp({ quality: 80 }).toBuffer();
  } catch {
    await dropUpload(loaded.access.userId, searchId, upload.id, storageKey);
    return { ok: false as const, code: "photo_type" as const };
  }
  if (webp.byteLength < 1) {
    await dropUpload(loaded.access.userId, searchId, upload.id, storageKey);
    return { ok: false as const, code: "photo_type" as const };
  }
  if (webp.byteLength > maxPhotoBytes) {
    await dropUpload(loaded.access.userId, searchId, upload.id, storageKey);
    return { ok: false as const, code: "photo_too_large" as const };
  }
  const photoId = crypto.randomUUID();
  const webpKey = `homes/${homeId}/${photoId}`;
  const registered = await withPhotoObjectIntent("photo", async tx => {
    if (!await lockSearchFence(tx, loaded.access.userId, searchId)) return false;
    await registerPhotoOutput(tx, { photoId, searchId, locator: webpKey });
    return true;
  });
  if (!registered) return { ok: false as const, code: "not_found" as const };
  await getBlobStore().put(webpKey, webp, "image/webp");
  try {
    const outcome = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, loaded.access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
      // Take the FK's home lock before claiming the upload; batch removal takes the same order.
      const [home] = await tx.select({ id: homes.id }).from(homes)
        .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId))).for("key share");
      if (!home) return { ok: false as const, code: "not_found" as const };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const taken = await tx.select({ position: photos.position }).from(photos).where(eq(photos.homeId, homeId));
        const position = smallestFree(new Set(taken.map((row) => row.position)));
        if (position == null) return { ok: false as const, code: "photo_cap" as const };
        if (attempt === 0 && beforePhotoInsert) await beforePhotoInsert(tx, position);
        try {
          return await tx.transaction(async (inner) => {
            photoPositionAttempts += 1;
            const claimed = await inner
              .update(photoUploads)
              .set({ completedAt: new Date() })
              .where(and(eq(photoUploads.id, upload.id), isNull(photoUploads.completedAt)))
              .returning({ id: photoUploads.id });
            if (claimed.length !== 1) return { ok: false as const, code: "validation" as const };
            await inner.insert(photos).values({
              id: photoId,
              homeId,
              storageKey: webpKey,
              contentType: "image/webp",
              byteSize: webp.byteLength,
              position,
              uploadedByUserId: upload.uploadedByUserId,
            });
            await handoffPhotoOutput(inner, photoId, searchId);
            return { ok: true as const, photoId, position };
          });
        } catch (error) {
          if (pgCode(error) !== "23505") throw error;
        }
      }
      return { ok: false as const, code: "photo_cap" as const };
    });
    if (!outcome.ok) {
      await bestEffortDelete(webpKey);
      return outcome;
    }
    await bestEffortDelete(storageKey);
    return outcome;
  } catch (error) {
    await bestEffortDelete(webpKey);
    throw error;
  }
}

export async function deletePhoto(actorUserId: string | null, searchId: string, homeId: string, photoId: string) {
  const loaded = await memberHome(actorUserId, searchId, homeId);
  if (!loaded.ok) return loaded;
  if (!uuidPattern.test(photoId)) return { ok: false as const, code: "not_found" as const };
  const [photo] = await getDb()
    .select()
    .from(photos)
    .where(and(eq(photos.id, photoId), eq(photos.homeId, homeId)));
  if (!photo) return { ok: false as const, code: "not_found" as const };
  const own = loaded.access.role === "partner" && photo.uploadedByUserId === loaded.access.userId;
  if (loaded.access.role !== "buyer" && !own) return { ok: false as const, code: "forbidden" as const };
  const result = await getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, loaded.access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    await tx.delete(photos).where(eq(photos.id, photo.id));
    return { ok: true as const, photoId: photo.id };
  });
  if (result.ok) await bestEffortDelete(photo.storageKey);
  return result;
}
