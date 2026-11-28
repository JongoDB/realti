import "server-only";
import { getEnv } from "../env-runtime";

// docs/specs/documents.md § Storage at $0: a private document store, separate from photos
// (lib/photos/blob-store.ts), with its own server-only token. Memory storage locally and in tests.
// Never a public store, never the photo token.
export type DocumentStore = {
  put(path: string, body: Uint8Array): Promise<void>;
  // useCache:false reads the provider directly, so an early not-found can't stick (§ Direct upload, 4).
  read(path: string, options?: { useCache?: boolean }): Promise<{ body: Uint8Array; byteSize: number } | null>;
  delete(path: string): Promise<void>;
};
export type MemoryDocumentStore = DocumentStore & { objects: Map<string, Uint8Array> };

const storeKey = Symbol.for("realti.localDocumentStore");
const local = globalThis as typeof globalThis & { [storeKey]?: DocumentStore | null };

export function setDocumentStoreForTests(store: DocumentStore | null) {
  local[storeKey] = store;
}

export function createMemoryDocumentStore(): MemoryDocumentStore {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async put(path, body) {
      if (objects.has(path)) throw new Error("document object exists"); // accepted objects can't be overwritten
      objects.set(path, new Uint8Array(body));
    },
    async read(path) {
      const found = objects.get(path);
      return found ? { body: new Uint8Array(found), byteSize: found.byteLength } : null;
    },
    async delete(path) {
      objects.delete(path);
    },
  };
}

function vercelStore(token: string): DocumentStore {
  return {
    async put() {
      // Bytes arrive only through the browser's direct upload with a one-path token.
      throw new Error("server-side document writes are not allowed");
    },
    async read(path, options) {
      const { get } = await import("@vercel/blob");
      const result = await get(path, { access: "private", token, useCache: options?.useCache ?? true });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      const body = new Uint8Array(await new Response(result.stream).arrayBuffer());
      return { body, byteSize: body.byteLength };
    },
    async delete(path) {
      const { del } = await import("@vercel/blob");
      await del(path, { token });
    },
  };
}

export function documentStoreToken(): string | undefined {
  return getEnv().DOCS_BLOB_READ_WRITE_TOKEN || undefined;
}

export function getDocumentStore(): DocumentStore {
  const env = getEnv();
  const testStore = local[storeKey];
  if (testStore) {
    if (env.VERCEL_ENV !== undefined) throw new Error("VERCEL_ENV: memory document storage is local only");
    return testStore;
  }
  if (process.env.NODE_ENV === "test") throw new Error("document store is not set");
  const token = documentStoreToken();
  if (!token) throw new Error("document store is not configured");
  return vercelStore(token);
}
