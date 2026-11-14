import { logEvent } from "../log";
import { getBlobStore } from "./blob-store";

export const homeRemovalStartBudgetMs = 75_000;

// after() shares the page's 90 seconds. Stop starting chunks at 75 seconds.
export type RemovalAfter = (callback: (deadline?: number) => Promise<void>) => void;
export function homeRemovalAfter(schedule: (callback: () => Promise<void>) => void): RemovalAfter {
  const deadline = Date.now() + homeRemovalStartBudgetMs;
  return (callback) => schedule(() => callback(deadline));
}

export async function removeHomeFiles(keys: string[], deadline: number) {
  const unique = [...new Set(keys)];
  let next = 0;
  let remaining = unique.length;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  // Let in-flight chunks finish until second 85, leaving five seconds to report failures.
  const stopped = new Promise<void>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve(); }, Math.max(0, deadline + 10_000 - Date.now()));
  });
  async function worker() {
    while (!controller.signal.aborted && next < unique.length && Date.now() < deadline) {
      const chunk = unique.slice(next, next + 100);
      next += chunk.length;
      try {
        await getBlobStore().deleteMany(chunk, controller.signal);
        remaining -= chunk.length;
      } catch {
        // Failed and unstarted chunks remain in the single failure count.
      }
    }
  }
  try {
    await Promise.race([Promise.all(Array.from({ length: Math.min(4, Math.ceil(unique.length / 100)) }, worker)), stopped]);
  } finally {
    clearTimeout(timer!);
  }
  if (remaining > 0) logEvent({ level: "error", msg: "blob delete failed", event: "blob.failed", count: remaining });
}
