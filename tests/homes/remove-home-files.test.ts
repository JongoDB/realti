import { captureLogStreams } from "../helpers/log-streams";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { homeRemovalAfter, removeHomeFiles } from "../../lib/photos/remove-home-files";

describe("docs/specs/search-management.md", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); setBlobStoreForTests(null); });
  it("chunks unique keys by 100 with at most four calls in flight", async () => {
    const store = createMemoryBlobStore();
    let active = 0;
    let maximum = 0;
    const sizes: number[] = [];
    store.deleteMany = async (keys) => {
      sizes.push(keys.length);
      maximum = Math.max(maximum, ++active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
    };
    setBlobStoreForTests(store);
    const keys = Array.from({ length: 950 }, (_, n) => `private/${n}`);
    await removeHomeFiles([...keys, ...keys], Date.now() + 75_000);
    expect(sizes).toEqual([...Array(9).fill(100), 50]);
    expect(maximum).toBe(4);
  });
  it("starts no chunk at the deadline and logs only one fixed line with the failed and remaining count", async () => {
    const store = createMemoryBlobStore();
    const logs = captureLogStreams();
    let now = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    store.deleteMany = vi.fn(async () => { now = 75_000; throw new Error("private key / URL must never be logged"); });
    setBlobStoreForTests(store);
    await removeHomeFiles(Array.from({ length: 501 }, (_, n) => `private/${n}`), 75_000);
    expect(store.deleteMany).toHaveBeenCalledTimes(1);
    expect(logs.lines()).toHaveLength(1);
    expect(logs.stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ level: "error", msg: "blob delete failed", event: "blob.failed", count: 501 }) + "\n");
  });
  it("counts the transaction and response time against the after budget", async () => {
    const store = createMemoryBlobStore();
    store.deleteMany = vi.fn();
    setBlobStoreForTests(store);
    let now = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const callbacks: (() => Promise<void>)[] = [];
    const schedule = homeRemovalAfter((callback) => callbacks.push(callback));
    now = 74_000;
    schedule((deadline) => removeHomeFiles(["private"], deadline!));
    expect(store.deleteMany).not.toHaveBeenCalled();
    now = 75_000;
    const logs = captureLogStreams();
    await callbacks[0]();
    expect(store.deleteMany).not.toHaveBeenCalled();
    expect(logs.lines()).toHaveLength(1);
  });
  it("aborts stalled chunks and logs unfinished keys before the route can time out", async () => {
    vi.useFakeTimers();
    const store = createMemoryBlobStore();
    const signals: (AbortSignal | undefined)[] = [];
    store.deleteMany = vi.fn((_keys, signal?: AbortSignal) => {
      signals.push(signal);
      return new Promise<void>(() => {});
    });
    setBlobStoreForTests(store);
    const logs = captureLogStreams();
    const removing = removeHomeFiles(Array.from({ length: 501 }, (_, n) => `private/${n}`), Date.now() + 75_000);
    expect(store.deleteMany).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(85_000);
    await removing;
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
    expect(logs.lines()).toHaveLength(1);
    expect(logs.stderr).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ level: "error", msg: "blob delete failed", event: "blob.failed", count: 501 }) + "\n");
  });

});
