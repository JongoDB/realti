import { logEvent } from "../log";
import { getBlobStore } from "./blob-store";

// after() shares the page's 90 seconds. Reserve the last 15 for in-flight work.
export type RemovalAfter = (callback: (deadline?: number) => Promise<void>) => void;
export function homeRemovalAfter(schedule: (callback: () => Promise<void>) => void): RemovalAfter {
  const deadline = Date.now() + 75_000;
  return (callback) => schedule(() => callback(deadline));
}

export async function removeHomeFiles(keys: string[], deadline: number) {
  const unique = [...new Set(keys)];
  let next = 0;
  let failed = 0;
  async function worker() {
    while (next < unique.length && Date.now() < deadline) {
      const chunk = unique.slice(next, next + 100);
      next += chunk.length;
      try {
        await getBlobStore().deleteMany(chunk);
      } catch {
        failed += chunk.length;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, Math.ceil(unique.length / 100)) }, worker));
  const count = failed + unique.length - next;
  if (count > 0) logEvent({ level: "error", msg: "blob delete failed", event: "blob.failed", count });
}
