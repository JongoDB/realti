import { deflateSync } from "node:zlib";

// Synthetic PDFs for docs/specs/documents.md tests: built here, never real household files.
type Obj = string | { dict: string; stream: Uint8Array | string };
const enc = new TextEncoder();
const bytes = (value: Uint8Array | string) => typeof value === "string" ? enc.encode(value) : value;

export function buildPdf(objects: Obj[], options: { trailer?: string; tail?: string; header?: string } = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => { const b = bytes(part); parts.push(b); length += b.byteLength; };
  push(options.header ?? "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n");
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(length);
    if (typeof object === "string") push(`${index + 1} 0 obj\n${object}\nendobj\n`);
    else {
      const data = bytes(object.stream);
      push(`${index + 1} 0 obj\n${object.dict.replace("%LENGTH%", String(data.byteLength))}\nstream\n`);
      push(data);
      push("\nendstream\nendobj\n");
    }
  });
  const xref = length;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${options.trailer ?? ""}>>\nstartxref\n${xref}\n%%EOF\n${options.tail ?? ""}`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

const escape = (text: string) => text.replace(/[\\()]/g, m => `\\${m}`);
function contentFor(lines: string[]) {
  return `BT /F1 11 Tf 13 TL 72 740 Td ${lines.map(line => `(${escape(line)}) Tj T*`).join(" ")} ET`;
}

// A text PDF with one page per entry in pages; each page is a list of lines.
export function textPdf(pages: string[][], options: { catalogExtra?: string; pageExtra?: string; extraObjects?: Obj[]; compress?: boolean; trailer?: string; tail?: string } = {}) {
  const n = pages.length;
  const fontId = 3 + 2 * n;
  const objects: Obj[] = [
    `<< /Type /Catalog /Pages 2 0 R ${options.catalogExtra ?? ""}>>`,
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i} 0 R`).join(" ")}] /Count ${n} >>`,
    ...pages.map((_, i) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${3 + n + i} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> ${options.pageExtra ?? ""}>>`),
    ...pages.map(lines => options.compress
      ? { dict: "<< /Length %LENGTH% /Filter /FlateDecode >>", stream: deflateSync(enc.encode(contentFor(lines))) }
      : { dict: "<< /Length %LENGTH% >>", stream: contentFor(lines) }),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...(options.extraObjects ?? []),
  ];
  return buildPdf(objects, { trailer: options.trailer, tail: options.tail });
}

// Object number of the first extra object for a textPdf with n pages.
export const firstExtraId = (pageCount: number) => 4 + 2 * pageCount;

// An object stream (/Type /ObjStm) holding the given objects, Flate-compressed.
export function objectStream(entries: { id: number; body: string }[]) {
  let header = "", body = "";
  for (const entry of entries) { header += `${entry.id} ${body.length} `; body += `${entry.body}\n`; }
  const data = header + body;
  return { dict: `<< /Type /ObjStm /N ${entries.length} /First ${header.length} /Length %LENGTH% /Filter /FlateDecode >>`, stream: deflateSync(enc.encode(data)) };
}
