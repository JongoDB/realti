import { getEnv } from "../env-runtime";

export type BlobStore = {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  read(key: string): Promise<{ body: Uint8Array; byteSize: number } | null>;
  delete(key: string): Promise<void>;
  deleteMany(keys: string[], signal?: AbortSignal): Promise<void>;
};

export type MemoryBlobStore = BlobStore & {
  objects: Map<string, { body: Uint8Array; contentType: string }>;
  delete: (key: string) => Promise<void>;
};

// Instrumentation and routes have separate module graphs but share this Node process.
const storeKey = Symbol.for("realti.localBlobStore");
const localAdapters = globalThis as typeof globalThis & { [storeKey]?: BlobStore | null };

export function setBlobStoreForTests(store: BlobStore | null) {
  localAdapters[storeKey] = store;
}

export function createMemoryBlobStore(): MemoryBlobStore {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  return {
    objects,
    async put(key, body, contentType) {
      objects.set(key, { body: new Uint8Array(body), contentType });
    },
    async read(key) {
      const found = objects.get(key);
      if (!found) return null;
      const body = new Uint8Array(found.body);
      return { body, byteSize: body.byteLength };
    },
    async deleteMany(keys) {
      for (const key of keys) objects.delete(key);
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

const vercelStore: BlobStore = {
  async put(key, body, contentType) {
    const { put } = await import("@vercel/blob");
    await put(key, Buffer.from(body), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType,
    });
  },
  async read(key) {
    const { get } = await import("@vercel/blob");
    const result = await get(key, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const body = new Uint8Array(await new Response(result.stream).arrayBuffer());
    return { body, byteSize: body.byteLength };
  },
  async deleteMany(keys, abortSignal) {
    const { del } = await import("@vercel/blob");
    await del(keys, { abortSignal });
  },
  async delete(key) {
    const { del } = await import("@vercel/blob");
    await del(key);
  },
};

export function getBlobStore(): BlobStore {
  const env = getEnv();
  const testStore = localAdapters[storeKey];
  if (testStore) {
    if (env.VERCEL_ENV !== undefined) throw new Error("VERCEL_ENV: memory blob storage is local only");
    return testStore;
  }
  // Tests inject a store so this process never opens a Vercel client.
  if (process.env.NODE_ENV === "test") throw new Error("blob store is not set");
  return vercelStore;
}
