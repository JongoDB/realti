import { DrizzleQueryError, eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataRightsCleanupObjects, homes, photoUploads, photos, searches } from "../../lib/db/schema";
import { scheduleSearchDeletion } from "../../lib/data-rights/deletion";
import { runSearchErasureWorker } from "../../lib/data-rights/worker";
import { completePhoto, preparePhoto } from "../../lib/photos/complete";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

async function uploadFixture() {
  const f = await commandFixture();
  const store = createMemoryBlobStore();
  setBlobStoreForTests(store);
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
  const prepared = await preparePhoto(f.people.buyer, f.search.id, f.home.id, { contentType: "image/png", byteSize: image.length });
  if (!prepared.ok) throw new Error(prepared.code);
  await store.put(prepared.storageKey, image, "image/png");
  return { ...f, store, prepared };
}

describe("docs/specs/data-rights.md: durable photo output locators", () => {
  beforeEach(resetApp);
  afterEach(() => { setBlobStoreForTests(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("keeps the exact generated key through erasure when PUT succeeds, suspension denies publication and cleanup fails", async () => {
    const f = await uploadFixture();
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    let generatedKey = "";
    let requestId = "";
    const put = f.store.put.bind(f.store);
    f.store.put = async (...args) => {
      await put(...args);
      generatedKey = args[0];
      const scheduled = await scheduleSearchDeletion({ userId: f.people.buyer, sessionCreatedAt: new Date() }, f.search.id, "Home", crypto.randomUUID());
      if (!scheduled.ok) throw new Error(scheduled.code);
      requestId = scheduled.requestId;
    };
    f.store.delete = async () => { throw new Error("synthetic disposal failure"); };
    expect(await completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey)).toEqual({ ok: false, code: "not_found" });
    expect(f.store.objects.has(generatedKey)).toBe(true);
    expect(await f.db.select().from(photos)).toHaveLength(0);
    await f.db.execute(sql`update data_deletion_requests set requested_at=clock_timestamp()-interval '8 days', purge_after=clock_timestamp()-interval '1 day' where id=${requestId}::uuid`);
    await f.db.execute(sql`insert into data_rights_runtime (id,worker_origin,project_id,generation) values (1,'https://realti.example','photo-output-test',1)
      on conflict (id) do update set worker_origin=excluded.worker_origin,project_id=excluded.project_id,generation=excluded.generation,lease_token=null,lease_expires_at=null`);
    expect(await runSearchErasureWorker({ db: f.db, authority: { origin: "https://realti.example", projectId: "photo-output-test" }, requestId })).toMatchObject({ code: "ok", erased: 1 });
    expect(await f.db.select().from(searches).where(eq(searches.id, f.search.id))).toHaveLength(0);
    expect(await f.db.select().from(homes).where(eq(homes.id, f.home.id))).toHaveLength(0);
    const manifests = await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator, generatedKey));
    expect(manifests).toEqual([expect.objectContaining({
      id: generatedKey.split("/").at(-1), objectId: generatedKey.split("/").at(-1), providerKind: "photo", locator: generatedKey,
      searchIdSnapshot: f.search.id, requestId, state: "cleanup_pending",
    })]);
    // Completed uploads still name raw originals whose best-effort deletion may have failed.
    expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator, f.prepared.storageKey))).toHaveLength(1);
  });

  it("commits a pending locator before PUT and hands it off atomically only after publication", async () => {
    const f = await uploadFixture();
    const put = f.store.put.bind(f.store);
    let generatedKey = "";
    f.store.put = async (...args) => {
      generatedKey = args[0];
      const [manifest] = await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator, generatedKey));
      expect(manifest).toMatchObject({ id: generatedKey.split("/").at(-1), objectId: generatedKey.split("/").at(-1), providerKind: "photo", requestId: null, searchIdSnapshot: f.search.id, state: "cleanup_pending" });
      expect(manifest.earliestSafeDelete).toBeInstanceOf(Date);
      const clock = await f.db.execute(sql`select clock_timestamp() as now`);
      expect(manifest.earliestSafeDelete.getTime()).toBeGreaterThan(new Date(clock.rows[0].now as string | Date).getTime() + 59 * 60 * 1000);
      expect((await f.db.select().from(photoUploads).where(eq(photoUploads.id, f.prepared.uploadId)))[0].completedAt).toBeNull();
      await put(...args);
    };
    const original = f.db.transaction.bind(f.db);
    vi.spyOn(f.db, "transaction").mockImplementation(async (work, config) => {
      const result = await original(work, config);
      if (result && typeof result === "object" && "photoId" in result && "ok" in result && result.ok) {
        expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator, generatedKey))).toHaveLength(0);
        expect(await f.db.select().from(photos).where(eq(photos.id, String(result.photoId)))).toHaveLength(1);
        expect((await f.db.select().from(photoUploads).where(eq(photoUploads.id, f.prepared.uploadId)))[0].completedAt).not.toBeNull();
      }
      return result;
    });
    expect(await completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey)).toMatchObject({ ok: true });
  });

  it("retains the locator when PUT stores bytes and then reports an uncertain failure", async () => {
    const f = await uploadFixture();
    const put = f.store.put.bind(f.store);
    let generatedKey = "";
    f.store.put = async (...args) => { generatedKey = args[0]; await put(...args); throw new Error("synthetic unknown PUT"); };
    await expect(completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey)).rejects.toThrow("synthetic unknown PUT");
    expect(f.store.objects.has(generatedKey)).toBe(true);
    expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator, generatedKey))).toEqual([expect.objectContaining({ requestId: null, searchIdSnapshot: f.search.id, state: "cleanup_pending" })]);
    expect(await f.db.select().from(photos)).toHaveLength(0);
  });

  it("does not PUT if suspension wins before generated-output registration", async () => {
    const f = await uploadFixture();
    const read = f.store.read.bind(f.store);
    f.store.read = async key => {
      const blob = await read(key);
      await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
      return blob;
    };
    const put = vi.spyOn(f.store, "put");
    expect(await completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey)).toEqual({ ok: false, code: "not_found" });
    expect(put).not.toHaveBeenCalled();
    expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.searchIdSnapshot, f.search.id))).toHaveLength(0);
  });

  it("retains a completed upload's original locator for erasure after raw cleanup fails", async () => {
    const f = await uploadFixture();
    f.store.delete = async () => { throw new Error("synthetic raw disposal failure"); };
    expect(await completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey)).toMatchObject({ ok: true });
    expect((await f.db.select().from(photoUploads).where(eq(photoUploads.id, f.prepared.uploadId)))[0].completedAt).not.toBeNull();
    expect(f.store.objects.has(f.prepared.storageKey)).toBe(true);
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const scheduled = await scheduleSearchDeletion({ userId: f.people.buyer, sessionCreatedAt: new Date() }, f.search.id, "Home", crypto.randomUUID());
    if (!scheduled.ok) throw new Error(scheduled.code);
    await f.db.execute(sql`update data_deletion_requests set requested_at=clock_timestamp()-interval '8 days',purge_after=clock_timestamp()-interval '1 day' where id=${scheduled.requestId}::uuid`);
    await f.db.execute(sql`insert into data_rights_runtime (id,worker_origin,project_id,generation) values (1,'https://realti.example','photo-output-test',1)
      on conflict(id) do update set worker_origin=excluded.worker_origin,project_id=excluded.project_id,generation=excluded.generation,lease_token=null,lease_expires_at=null`);
    expect(await runSearchErasureWorker({ db:f.db, authority:{origin:"https://realti.example",projectId:"photo-output-test"}, requestId:scheduled.requestId })).toMatchObject({ code:"ok",erased:1 });
    expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator,f.prepared.storageKey))).toEqual([expect.objectContaining({ providerKind:"photo_upload", requestId:scheduled.requestId, searchIdSnapshot:f.search.id, state:"cleanup_pending" })]);
  });


  it("registration faults expose a fixed error without SQL, locator, parameters or cause and never PUT", async () => {
    const f = await uploadFixture();
    const canary = "PRIVATE_OUTPUT_LOCATOR_CANARY";
    const logs = [vi.spyOn(console, "log").mockImplementation(() => {}), vi.spyOn(console, "error").mockImplementation(() => {}), vi.spyOn(console, "warn").mockImplementation(() => {})];
    vi.spyOn(f.db, "transaction").mockRejectedValueOnce(new DrizzleQueryError(`insert cleanup ${canary}`, [canary], new Error(canary)));
    const put = vi.spyOn(f.store, "put");
    let failure: unknown;
    try { await completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey); }
    catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe("photo_output_registration_failed");
    expect((failure as Error).cause).toBeUndefined();
    expect(JSON.stringify(failure, Object.getOwnPropertyNames(failure))).not.toContain(canary);
    expect(String(failure)).not.toContain(canary);
    expect(logs.flatMap(log => log.mock.calls).flat().join(" ")).not.toContain(canary);
    expect(put).not.toHaveBeenCalled();
  });


  it.each([false, true])("retains invalid raw upload intent before bookkeeping deletion even when immediate disposal succeeds=%s", async succeeds => {
    const f = await uploadFixture();
    await f.store.put(f.prepared.storageKey, Buffer.from("<svg></svg>"), "image/png");
    const dispose = f.store.delete.bind(f.store);
    f.store.delete = async key => {
      const [manifest] = await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator, key));
      expect(manifest).toMatchObject({ objectId:f.prepared.uploadId,providerKind:"photo_upload",requestId:null,searchIdSnapshot:f.search.id,state:"cleanup_pending" });
      expect(await f.db.select().from(photoUploads).where(eq(photoUploads.id, f.prepared.uploadId))).toHaveLength(0);
      if (!succeeds) throw new Error("synthetic raw disposal failure");
      await dispose(key);
    };
    expect(await completePhoto(f.people.buyer, f.search.id, f.home.id, f.prepared.storageKey)).toMatchObject({ ok:false,code:"photo_type" });
    const [manifest] = await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator,f.prepared.storageKey));
    expect(manifest).toMatchObject({ objectId:f.prepared.uploadId,providerKind:"photo_upload",requestId:null,state:"cleanup_pending" });
    const clock=await f.db.execute(sql`select clock_timestamp() as now`);
    expect(manifest.earliestSafeDelete.getTime()).toBeGreaterThan(new Date(clock.rows[0].now as string|Date).getTime()+59*60*1000);
  });

  it("retains stale raw upload intent in the transaction that removes its bookkeeping", async () => {
    const f=await uploadFixture();
    await f.db.update(photoUploads).set({createdAt:new Date(Date.now()-2*60*60*1000)}).where(eq(photoUploads.id,f.prepared.uploadId));
    f.store.delete=async key=>{
      expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator,key))).toEqual([expect.objectContaining({providerKind:"photo_upload",objectId:f.prepared.uploadId,searchIdSnapshot:f.search.id,requestId:null})]);
      throw new Error("synthetic stale disposal failure");
    };
    expect(await preparePhoto(f.people.buyer,f.search.id,f.home.id,{contentType:"image/png",byteSize:10})).toMatchObject({ok:true});
    expect(await f.db.select().from(photoUploads).where(eq(photoUploads.id,f.prepared.uploadId))).toHaveLength(0);
    expect(await f.db.select().from(dataRightsCleanupObjects).where(eq(dataRightsCleanupObjects.locator,f.prepared.storageKey))).toHaveLength(1);
  });


  it.each(["invalid", "stale"])("%s raw intent faults are sanitized and cannot remove bookkeeping", async kind => {
    const f = await uploadFixture();
    if (kind === "invalid") await f.store.put(f.prepared.storageKey, Buffer.from("<svg></svg>"), "image/png");
    else await f.db.update(photoUploads).set({ createdAt: new Date(Date.now()-2*60*60*1000) }).where(eq(photoUploads.id,f.prepared.uploadId));
    const canary = "PRIVATE_RAW_LOCATOR_CANARY";
    vi.spyOn(f.db,"transaction").mockRejectedValueOnce(new DrizzleQueryError(`insert cleanup ${canary}`,[canary],new Error(canary)));
    const dispose = vi.spyOn(f.store,"delete");
    const operation = kind === "invalid"
      ? completePhoto(f.people.buyer,f.search.id,f.home.id,f.prepared.storageKey)
      : preparePhoto(f.people.buyer,f.search.id,f.home.id,{contentType:"image/png",byteSize:10});
    const failure = await operation.then(()=>undefined,error=>error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toBe("photo_upload_registration_failed");
    expect(failure.cause).toBeUndefined();
    expect(JSON.stringify(failure,Object.getOwnPropertyNames(failure))).not.toContain(canary);
    expect(await f.db.select().from(photoUploads).where(eq(photoUploads.id,f.prepared.uploadId))).toHaveLength(1);
    expect(dispose).not.toHaveBeenCalled();
  });

});
