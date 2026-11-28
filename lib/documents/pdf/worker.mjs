// docs/specs/documents.md § Direct upload and verification (RLT-60a-2): the terminable verification
// worker. It receives the file's bytes, runs the structural scan, then PDF.js for the page count and
// each page's text, and posts back either a refusal code or { pageCount, pages }. Nothing here
// touches the network, the database or storage. The parent enforces the time and memory limits.
import { parentPort, workerData } from "node:worker_threads";
import { scanPdf, checkVersion } from "./scan.mjs";

const maxPages = 200;
const maxTextBytes = 2 * 1024 * 1024;
const activeAnnotations = new Set(["FileAttachment", "RichMedia", "Screen", "Movie", "Sound", "3D"]);

async function check(bytes) {
  const scan = scanPdf(bytes);
  if (!scan.ok) return scan;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc, task;
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes), stopAtErrors: true, isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
      disableAutoFetch: true, disableStream: true, enableXfa: true, verbosity: 0,
    });
    doc = await task.promise;
  } catch (error) {
    return { ok: false, code: error && error.name === "PasswordException" ? "encrypted" : "uncheckable" };
  }
  try {
    if (doc.numPages < 1 || doc.numPages > maxPages) return { ok: false, code: "page_limit" };
    // A second, independent look through PDF.js's own view of the document.
    if (doc.isPureXfa || await doc.getAttachments() || await doc.getJSActions()) return { ok: false, code: "active_content" };
    // Form fields that run JavaScript, as PDF.js resolves them.
    const fields = await doc.getFieldObjects();
    if (fields && Object.values(fields).flat().some((field) => field && field.actions)) return { ok: false, code: "active_content" };
    const pages = [];
    let size = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      if (await page.getJSActions()) return { ok: false, code: "active_content" };
      for (const annotation of await page.getAnnotations()) {
        if (activeAnnotations.has(annotation.subtype) || annotation.actions || annotation.action === "JavaScript") return { ok: false, code: "active_content" };
        // Only web and mail links: PDF.js reports Launch and GoToR targets as other URLs.
        const target = annotation.unsafeUrl ?? annotation.url;
        if (annotation.attachment || annotation.resetForm || (target && !/^(https?:|mailto:)/i.test(String(target)))) return { ok: false, code: "active_content" };
      }
      // Canonical page text (§ Serving): item order, a space between items, LF where an item ends a line, NFC.
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) {
        if (typeof item.str !== "string") continue;
        text += item.str + (item.hasEOL ? "\n" : " ");
      }
      text = text.replace(/\r\n?/g, "\n").normalize("NFC").trimEnd();
      size += Buffer.byteLength(text);
      if (size > maxTextBytes) return { ok: false, code: "resource_limit" };
      pages.push(text);
      page.cleanup();
    }
    return { ok: true, pageCount: doc.numPages, pages, checkVersion };
  } catch {
    return { ok: false, code: "uncheckable" };
  } finally {
    await task.destroy();
  }
}

check(workerData.bytes).then(result => parentPort.postMessage(result), () => parentPort.postMessage({ ok: false, code: "uncheckable" }));
