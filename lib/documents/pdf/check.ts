import "server-only";
import { Worker } from "node:worker_threads";

// docs/specs/documents.md § Direct upload and verification: "A terminable parser worker has 20
// seconds and 256 MiB of JS heap, plus the decoded-buffer limits below."
export type PdfCheck =
  | { ok: true; pageCount: number; pages: string[]; checkVersion: string }
  | { ok: false; code: "not_pdf" | "trailing_data" | "encrypted" | "active_content" | "resource_limit" | "uncheckable" | "page_limit" };

export const workerLimits = { timeoutMs: 20_000, heapMb: 256 };

export function checkPdf(bytes: Uint8Array, options: { timeoutMs?: number } = {}): Promise<PdfCheck> {
  return new Promise(resolve => {
    let settled = false;
    const settle = (result: PdfCheck) => { if (!settled) { settled = true; resolve(result); } };
    const worker = new Worker(new URL("./worker.mjs", import.meta.url), {
      workerData: { bytes },
      resourceLimits: { maxOldGenerationSizeMb: workerLimits.heapMb, maxYoungGenerationSizeMb: 32 },
    });
    const timer = setTimeout(() => { settle({ ok: false, code: "resource_limit" }); void worker.terminate(); }, options.timeoutMs ?? workerLimits.timeoutMs);
    worker.once("message", (result: PdfCheck) => { clearTimeout(timer); settle(result); void worker.terminate(); });
    // Out of memory, a crash or an early exit: the file can't be checked within the limits.
    worker.once("error", () => { clearTimeout(timer); settle({ ok: false, code: "resource_limit" }); });
    worker.once("exit", () => { clearTimeout(timer); settle({ ok: false, code: "uncheckable" }); });
  });
}
