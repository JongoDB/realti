// docs/specs/documents.md § Content checks and duplicates (RLT-60a-2): a bounded structural scan of a
// PDF's bytes, run inside the verification worker beside PDF.js. Plain JavaScript, so the worker can
// load it directly.
//
// What it checks, and why this way: PDF.js does not expose a file's decoded objects, so this scan
// decodes every object stream and every Flate stream itself (bounded by zlib's maxOutputLength), and
// looks for the names that start active content or carry attachments, after undoing #xx name escapes.
// It reads the whole file, so earlier incremental revisions are covered too. It errs on the side of
// refusing: an unexpected name anywhere refuses the file with the "active content" copy.
import { inflateSync } from "node:zlib";

export const checkVersion = "docs-check-v1";
export const limits = { decodedBytes: 64 * 1024 * 1024, objects: 100_000, depth: 100 };

// Names whose presence means JavaScript, launching or importing, form submission, embedded or
// external files, XFA, rich media, or encryption. Static /URI links and signature fields are fine.
const forbidden = new Set([
  "JavaScript", "JS", "Launch", "SubmitForm", "ImportData", "ResetForm", "EmbeddedFile", "EmbeddedFiles", "FileAttachment",
  "GoToE", "GoToR", "XFA", "RichMedia", "RichMediaContent", "RichMediaExecute", "Movie", "Sound", "Rendition", "Encrypt",
  "Collection", "AF", "OpenAction", "AA",
]);
// OpenAction and AA are containers: a static /GoTo open action or a page /AA with no forbidden action
// is harmless, but the actions they hold are already caught by name, so these two are only reported
// when they lead to a forbidden action. They are listed so the check below can skip them.
const containers = new Set(["OpenAction", "AA"]);

const decoder = new TextDecoder("latin1");

function normalizeName(raw) {
  try { return raw.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))); } catch { return raw; }
}

// The names in a piece of PDF syntax, with escapes undone.
function names(text) {
  const found = [];
  for (const match of text.matchAll(/\/([^\s/<>[\]{}()%]+)/g)) found.push(normalizeName(match[1]));
  return found;
}

function maxDepth(text) {
  let depth = 0, max = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if ((c === "<" && next === "<") || c === "[") { depth++; if (c === "<") i++; if (depth > max) max = depth; }
    else if ((c === ">" && next === ">") || c === "]") { depth = Math.max(0, depth - 1); if (c === ">") i++; }
  }
  return max;
}

// Every stream: its dictionary text and its raw data.
function streams(bytes, text) {
  const found = [];
  const re = /stream\r?\n/g;
  let match;
  while ((match = re.exec(text))) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    const dictStart = text.lastIndexOf("obj", match.index);
    const dict = dictStart >= 0 ? text.slice(dictStart, match.index) : "";
    let dataEnd = end;
    if (text[dataEnd - 1] === "\n") dataEnd--;
    if (text[dataEnd - 1] === "\r") dataEnd--;
    found.push({ dict, data: bytes.subarray(start, dataEnd) });
    re.lastIndex = end + 9;
  }
  return found;
}

const imageFilters = new Set(["DCTDecode", "JPXDecode", "CCITTFaxDecode", "JBIG2Decode"]);

// Returns { ok: true, objects } or { ok: false, code } with code one of
// "not_pdf" | "trailing_data" | "encrypted" | "active_content" | "resource_limit" | "uncheckable".
export function scanPdf(bytes) {
  if (bytes.byteLength < 8 || decoder.decode(bytes.subarray(0, 5)) !== "%PDF-") return { ok: false, code: "not_pdf" };
  const text = decoder.decode(bytes);
  // The file must end at its final %%EOF, with only whitespace after it: no appended archive or program.
  const eof = text.lastIndexOf("%%EOF");
  if (eof < 0) return { ok: false, code: "uncheckable" };
  if (!/^[\s\0]*$/.test(text.slice(eof + 5))) return { ok: false, code: "trailing_data" };

  let decoded = 0;
  let objects = (text.match(/\b\d+\s+\d+\s+obj\b/g) ?? []).length;
  const syntax = [text];
  for (const stream of streams(bytes, text)) {
    const filters = names(stream.dict.match(/\/Filter\s*(\[[^\]]*\]|\/[^\s/<>[\]]+)/)?.[1] ?? "");
    const isObjectStream = /\/Type\s*\/ObjStm\b/.test(stream.dict);
    if (filters.length === 0) { if (isObjectStream) syntax.push(decoder.decode(stream.data)); continue; }
    if (filters.every(filter => imageFilters.has(filter))) continue;
    if (filters.length !== 1 || filters[0] !== "FlateDecode") {
      // Other filter chains (LZW, ASCII85, run-length…) aren't decoded here, so the file can't be checked.
      return { ok: false, code: "uncheckable" };
    }
    let data;
    try { data = inflateSync(stream.data, { maxOutputLength: limits.decodedBytes - decoded + 1 }); }
    catch (error) {
      if (error && (error.code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength|buffer/i.test(String(error.message)))) return { ok: false, code: "resource_limit" };
      return { ok: false, code: "uncheckable" };
    }
    decoded += data.byteLength;
    if (decoded > limits.decodedBytes) return { ok: false, code: "resource_limit" };
    if (isObjectStream) {
      objects += Number(stream.dict.match(/\/N\s+(\d+)/)?.[1] ?? 0);
      syntax.push(decoder.decode(data));
    }
  }
  if (objects > limits.objects) return { ok: false, code: "resource_limit" };
  for (const part of syntax) {
    if (maxDepth(part) > limits.depth) return { ok: false, code: "resource_limit" };
    for (const name of names(part)) {
      if (name === "Encrypt") return { ok: false, code: "encrypted" };
      if (forbidden.has(name) && !containers.has(name)) return { ok: false, code: "active_content" };
    }
  }
  return { ok: true, objects };
}
