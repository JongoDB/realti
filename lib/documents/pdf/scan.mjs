// docs/specs/documents.md § Content checks and duplicates (RLT-60a-2): a bounded structural scan of a
// PDF's bytes, run inside the verification worker beside PDF.js. Plain JavaScript, so the worker can
// load it directly.
//
// How it works, and why it fails closed:
// - Every `stream` must belong to a properly parsed `N G obj << … >>` object (a string-aware
//   tokenizer must agree on where the dictionary ends), so text inside a string can't fake one.
// - A stream's extent follows PDF.js: /Length (direct, or an indirect integer defined exactly once)
//   when "endstream" follows it, else the first "endstream".
// - Every stream that isn't a plain image is fully decoded (Flate with PNG or TIFF predictors,
//   ASCIIHex, ASCII85, RunLength) and its output is scanned whatever its /Type, so object streams
//   can't hide objects. A filter it can't decode, an indirect /Filter, or an external /F refuses.
// - An image's data isn't decoded, so it must not look like an object stream or contain object syntax.
// - Everything outside stream data is scanned byte for byte, strings included.
// - Names end at the PDF delimiters and whitespace (NUL included), with #xx escapes undone.
// Residual: other PDF readers (Acrobat, Preview) parse damaged files in their own ways; a file this
// scan and PDF.js both accept could still be read differently elsewhere. Files are never opened in
// Realti, only downloaded.
import { inflateSync } from "node:zlib";

export const checkVersion = "docs-check-v2";
export const limits = { decodedBytes: 64 * 1024 * 1024, objects: 100_000, depth: 100 };

// Names whose presence means JavaScript, launching or importing, form submission or reset, embedded
// or external files, XFA, rich media, or encryption. /OpenAction and /AA are containers and only
// refuse through what they hold; static /GoTo and /URI actions and signature fields are fine.
const forbidden = new Set([
  "JavaScript", "JS", "Launch", "SubmitForm", "ImportData", "ResetForm", "EmbeddedFile", "EmbeddedFiles", "FileAttachment",
  "GoToE", "GoToR", "XFA", "RichMedia", "RichMediaContent", "RichMediaExecute", "Movie", "Sound", "Rendition",
  "Collection", "AF", "Encrypt",
]);
const imageFilters = new Set(["DCTDecode", "DCT", "JPXDecode", "CCITTFaxDecode", "CCF", "JBIG2Decode"]);
const decodable = new Set(["FlateDecode", "Fl", "ASCIIHexDecode", "AHx", "ASCII85Decode", "A85", "RunLengthDecode", "RL"]);

const latin1 = new TextDecoder("latin1");
const isWhite = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const isDelim = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
// A name runs to the next PDF whitespace or delimiter.
const nameRe = /\/([^\x00\t\n\f\r ()<>[\]{}/%]*)/g;
const unescapeName = (raw) => raw.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

class Refuse extends Error { constructor(code) { super(code); this.code = code; } }
const refuse = (code) => { throw new Refuse(code); };

// Scan text for forbidden names. Any name with a control character is refused too.
function scanNames(text) {
  for (const match of text.matchAll(nameRe)) {
    const name = unescapeName(match[1]);
    if (name === "Encrypt") refuse("encrypted");
    if (forbidden.has(name) || /[\x00-\x1f\x7f]/.test(name)) refuse("active_content");
  }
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

// A small PDF tokenizer and object parser, enough to read one object's dictionary.
function lexer(bytes, start) {
  let pos = start;
  function skip() {
    for (;;) {
      while (pos < bytes.length && isWhite(bytes[pos])) pos++;
      if (bytes[pos] === 37) { while (pos < bytes.length && bytes[pos] !== 10 && bytes[pos] !== 13) pos++; continue; }
      return;
    }
  }
  function next() {
    skip();
    if (pos >= bytes.length) return null;
    const c = bytes[pos];
    const at = pos;
    if (c === 60 && bytes[pos + 1] === 60) { pos += 2; return { t: "<<", at }; }
    if (c === 62 && bytes[pos + 1] === 62) { pos += 2; return { t: ">>", at }; }
    if (c === 91 || c === 93 || c === 123 || c === 125) { pos++; return { t: String.fromCharCode(c), at }; }
    if (c === 40) {
      let depth = 0;
      for (; pos < bytes.length; pos++) {
        const b = bytes[pos];
        if (b === 92) { pos++; continue; }
        if (b === 40) depth++;
        else if (b === 41 && --depth === 0) { pos++; return { t: "string", at }; }
      }
      refuse("uncheckable");
    }
    if (c === 60) {
      const end = bytes.indexOf(62, pos);
      if (end < 0) refuse("uncheckable");
      pos = end + 1;
      return { t: "string", at };
    }
    if (c === 47) {
      pos++;
      const from = pos;
      while (pos < bytes.length && !isWhite(bytes[pos]) && !isDelim(bytes[pos])) pos++;
      return { t: "name", v: unescapeName(latin1.decode(bytes.subarray(from, pos))), at };
    }
    if (c === 41 || c === 62) refuse("uncheckable");
    const from = pos;
    while (pos < bytes.length && !isWhite(bytes[pos]) && !isDelim(bytes[pos])) pos++;
    const word = latin1.decode(bytes.subarray(from, pos));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: "num", v: Number(word), at };
    return { t: "kw", v: word, at };
  }
  return { next, get pos() { return pos; } };
}

function parseValue(lex, tok, depth = 0) {
  if (depth > limits.depth) refuse("resource_limit");
  if (!tok) refuse("uncheckable");
  if (tok.t === "<<") {
    const dict = new Map();
    for (;;) {
      const key = lex.next();
      if (!key) refuse("uncheckable");
      if (key.t === ">>") return { value: dict, end: key.at };
      if (key.t !== "name") refuse("uncheckable");
      dict.set(key.v, parseValue(lex, lex.next(), depth + 1).value);
    }
  }
  if (tok.t === "[") {
    const items = [];
    for (;;) {
      const item = lex.next();
      if (!item) refuse("uncheckable");
      if (item.t === "]") return { value: items };
      items.push(parseValue(lex, item, depth + 1).value);
    }
  }
  if (tok.t === "num") {
    // N G R is a reference.
    const save = lex.pos;
    const second = lex.next();
    if (second?.t === "num") {
      const third = lex.next();
      if (third?.t === "kw" && third.v === "R") return { value: { ref: [tok.v, second.v] } };
    }
    // Not a reference: give back what was read ahead.
    lex.reset(save);
    return { value: tok.v };
  }
  if (tok.t === "name") return { value: { name: tok.v } };
  if (tok.t === "string") return { value: { string: true } };
  if (tok.t === "kw") return { value: tok.v };
  refuse("uncheckable");
}

// parseValue reads ahead after a number to look for a reference, so it needs a lexer that can rewind.
function rewindingLexer(bytes, start) {
  let inner = lexer(bytes, start);
  const api = {
    next: () => inner.next(),
    get pos() { return inner.pos; },
    reset: (at) => { inner = lexer(bytes, at); },
  };
  return api;
}

function parseDictAt(bytes, start) {
  const lex = rewindingLexer(bytes, start);
  const open = lex.next();
  if (open?.t !== "<<") refuse("uncheckable");
  const parsed = parseValue(lex, open);
  return { dict: parsed.value, end: parsed.end };
}

// Indirect integers defined as `N G obj <int> endobj`, for /Length. Two different definitions refuse.
function integerObjects(text) {
  const found = new Map();
  for (const m of text.matchAll(/(?<![0-9])(\d+)\s+(\d+)\s+obj\s*(\d+)\s*endobj/g)) {
    const key = `${m[1]} ${m[2]}`;
    const value = Number(m[3]);
    if (found.has(key) && found.get(key) !== value) found.set(key, NaN);
    else found.set(key, value);
  }
  return found;
}

// Decoders. Each returns bytes or refuses.
function inflate(data, budget) {
  try { return inflateSync(data, { maxOutputLength: budget + 1 }); }
  catch (error) {
    if (error && (error.code === "ERR_BUFFER_TOO_LARGE" || /maxOutputLength/i.test(String(error.message)))) refuse("resource_limit");
    refuse("uncheckable");
  }
}
function asciiHex(data) {
  const hex = latin1.decode(data).replace(/[\x00\t\n\f\r ]/g, "");
  const end = hex.indexOf(">");
  const body = end < 0 ? hex : hex.slice(0, end);
  if (/[^0-9A-Fa-f]/.test(body)) refuse("uncheckable");
  const padded = body.length % 2 ? `${body}0` : body;
  return Uint8Array.from(padded.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}
function ascii85(data) {
  let text = latin1.decode(data).replace(/[\x00\t\n\f\r ]/g, "");
  if (text.startsWith("<~")) text = text.slice(2);
  const end = text.indexOf("~>");
  if (end >= 0) text = text.slice(0, end);
  const out = [];
  let group = [];
  for (const ch of text) {
    if (ch === "z" && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    const code = ch.charCodeAt(0) - 33;
    if (code < 0 || code > 84) refuse("uncheckable");
    group.push(code);
    if (group.length === 5) {
      let value = 0;
      for (const digit of group) value = value * 85 + digit;
      out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
      group = [];
    }
  }
  if (group.length) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let value = 0;
    for (const digit of group) value = value * 85 + digit;
    const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    out.push(...bytes.slice(0, n - 1));
  }
  return Uint8Array.from(out);
}
function runLength(data) {
  const out = [];
  for (let i = 0; i < data.length;) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) { for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]); }
    else { const b = data[i++]; for (let k = 0; k < 257 - n; k++) out.push(b); }
  }
  return Uint8Array.from(out);
}
function unpredict(data, parms) {
  const predictor = num(parms?.get?.("Predictor"), 1);
  if (predictor === 1) return data;
  const colors = num(parms.get("Colors"), 1), bpc = num(parms.get("BitsPerComponent"), 8), columns = num(parms.get("Columns"), 1);
  if (![1, 2, 4, 8, 16].includes(bpc) || colors < 1 || colors > 32 || columns < 1 || columns > 1 << 20) refuse("uncheckable");
  const rowBytes = Math.ceil((colors * bpc * columns) / 8);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  if (predictor === 2) {
    if (bpc !== 8) refuse("uncheckable");
    const out = Uint8Array.from(data);
    for (let row = 0; row < out.length; row += rowBytes) {
      for (let i = row + colors; i < Math.min(row + rowBytes, out.length); i++) out[i] = (out[i] + out[i - colors]) & 255;
    }
    return out;
  }
  if (predictor < 10 || predictor > 15) refuse("uncheckable");
  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  let prev = new Uint8Array(rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowBytes + 1)];
    const line = data.subarray(r * (rowBytes + 1) + 1, (r + 1) * (rowBytes + 1));
    const cur = new Uint8Array(rowBytes);
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= bpp ? cur[i - bpp] : 0, up = prev[i], upLeft = i >= bpp ? prev[i - bpp] : 0;
      let value = line[i];
      if (type === 1) value += left;
      else if (type === 2) value += up;
      else if (type === 3) value += (left + up) >> 1;
      else if (type === 4) { const p = left + up - upLeft, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft); value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft; }
      else if (type !== 0) refuse("uncheckable");
      cur[i] = value & 255;
    }
    out.set(cur, r * rowBytes);
    prev = cur;
  }
  return out;
}
function num(value, fallback) {
  if (value === undefined || value === null || value === "null") return fallback;
  if (typeof value !== "number") refuse("uncheckable");
  return value;
}
const asList = (value) => value === undefined || value === "null" ? [] : Array.isArray(value) ? value : [value];

// Returns { ok: true, objects } or { ok: false, code } with code one of
// "not_pdf" | "trailing_data" | "encrypted" | "active_content" | "resource_limit" | "uncheckable".
export function scanPdf(bytes) {
  try { return scan(bytes); }
  catch (error) {
    if (error instanceof Refuse) return { ok: false, code: error.code };
    return { ok: false, code: "uncheckable" };
  }
}

function scan(bytes) {
  if (bytes.byteLength < 8 || latin1.decode(bytes.subarray(0, 5)) !== "%PDF-") refuse("not_pdf");
  const text = latin1.decode(bytes);
  // The file must end at its final %%EOF, with only whitespace after it: no appended archive or program.
  const eof = text.lastIndexOf("%%EOF");
  if (eof < 0) refuse("uncheckable");
  if (!/^[\x00\t\n\f\r ]*$/.test(text.slice(eof + 5))) refuse("trailing_data");

  const integers = integerObjects(text);
  const outside = [];
  let objects = (text.match(/(?<![0-9])\d+\s+\d+\s+obj\b/g) ?? []).length;
  let decoded = 0;
  let cursor = 0;
  // Each `>> stream` in order. The search resumes after the previous stream's data.
  const streamRe = />>(?:[\x00\t\n\f\r ]|%[^\r\n]*)*stream(?![^\x00\t\n\f\r ()<>[\]{}/%])/g;
  for (;;) {
    streamRe.lastIndex = cursor;
    const match = streamRe.exec(text);
    if (!match) break;
    const dictEnd = match.index;
    // The stream must belong to the nearest object header before it, and the tokenizer must agree
    // that this `>>` closes that object's dictionary.
    const head = text.lastIndexOf(" obj", dictEnd);
    const headers = [...text.slice(Math.max(cursor, head - 40), dictEnd).matchAll(/(?<![0-9])(\d+)\s+(\d+)\s+obj\b/g)];
    const header = headers.at(-1);
    if (!header) refuse("uncheckable");
    const headerAt = Math.max(cursor, head - 40) + header.index;
    const dictStart = text.indexOf("<<", headerAt + header[0].length);
    if (dictStart < 0 || dictStart > dictEnd) refuse("uncheckable");
    if (!/^[\x00\t\n\f\r ]*$/.test(text.slice(headerAt + header[0].length, dictStart))) refuse("uncheckable");
    const { dict, end } = parseDictAt(bytes, dictStart);
    if (end !== dictEnd) refuse("uncheckable");
    outside.push(text.slice(cursor, match.index + match[0].length));

    // Data starts after the end of the `stream` line, as PDF.js reads it.
    let dataStart = match.index + match[0].length;
    while (dataStart < bytes.length && bytes[dataStart] !== 10 && bytes[dataStart] !== 13) dataStart++;
    if (bytes[dataStart] === 13 && bytes[dataStart + 1] === 10) dataStart += 2; else dataStart++;
    let length = dict.get("Length");
    if (length && typeof length === "object" && "ref" in length) length = integers.get(`${length.ref[0]} ${length.ref[1]}`);
    let dataEnd = -1;
    if (typeof length === "number" && Number.isInteger(length) && length >= 0 && dataStart + length <= bytes.length) {
      const after = text.slice(dataStart + length, dataStart + length + 64);
      if (/^[\x00\t\n\f\r ]*endstream/.test(after)) dataEnd = dataStart + length;
    } else if (Number.isNaN(length)) refuse("uncheckable");
    let resumeAt;
    if (dataEnd < 0) {
      const found = text.indexOf("endstream", dataStart);
      if (found < 0) refuse("uncheckable");
      dataEnd = found;
      if (text[dataEnd - 1] === "\n") dataEnd--;
      if (text[dataEnd - 1] === "\r") dataEnd--;
      resumeAt = found + 9;
    } else resumeAt = text.indexOf("endstream", dataEnd) + 9;
    const data = bytes.subarray(dataStart, Math.max(dataStart, dataEnd));

    // External data, and filters given indirectly, can't be checked.
    if (dict.has("F") || dict.has("FFilter") || dict.has("FDecodeParms")) refuse("uncheckable");
    const filterValue = dict.get("Filter");
    const parmsValue = dict.get("DecodeParms") ?? dict.get("DP");
    if (filterValue && typeof filterValue === "object" && "ref" in filterValue) refuse("uncheckable");
    if (parmsValue && typeof parmsValue === "object" && "ref" in parmsValue) refuse("uncheckable");
    const filters = asList(filterValue).map((f) => (f && typeof f === "object" && "name" in f ? f.name : refuse("uncheckable")));
    const parms = asList(parmsValue);
    const subtype = dict.get("Subtype");
    const containerKeys = ["N", "First", "W", "Extends", "Index", "Prev"].some((key) => dict.has(key))
      || ["ObjStm", "XRef"].includes(dict.get("Type")?.name);
    if (filters.length && imageFilters.has(filters.at(-1))) {
      // An image's data isn't decoded. It must be a real image and hold no object syntax.
      if (subtype?.name !== "Image" || containerKeys) refuse("uncheckable");
      if (/(?<![0-9])\d+\s+\d+\s+obj\b|endobj|trailer|startxref/.test(latin1.decode(data))) refuse("uncheckable");
    } else {
      let out = data;
      filters.forEach((filter, index) => {
        if (!decodable.has(filter)) refuse("uncheckable");
        const p = parms[index];
        const parm = p instanceof Map ? p : p === undefined || p === "null" ? null : refuse("uncheckable");
        if (filter === "FlateDecode" || filter === "Fl") out = unpredict(inflate(out, limits.decodedBytes - decoded), parm);
        else if (parm) refuse("uncheckable");
        else if (filter === "ASCIIHexDecode" || filter === "AHx") out = asciiHex(out);
        else if (filter === "ASCII85Decode" || filter === "A85") out = ascii85(out);
        else out = runLength(out);
        decoded += out.byteLength;
        if (decoded > limits.decodedBytes) refuse("resource_limit");
      });
      const body = latin1.decode(out);
      scanNames(body);
      if (containerKeys) {
        objects += typeof dict.get("N") === "number" ? dict.get("N") : 0;
        if (maxDepth(body) > limits.depth) refuse("resource_limit");
      }
    }
    if (objects > limits.objects) refuse("resource_limit");
    cursor = resumeAt;
  }
  outside.push(text.slice(cursor));
  for (const part of outside) {
    scanNames(part);
    if (maxDepth(part) > limits.depth) refuse("resource_limit");
  }
  if (objects > limits.objects) refuse("resource_limit");
  return { ok: true, objects };
}
