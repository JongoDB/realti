// Version 1: no navigation removal, whitespace collapsing, or inferred markers.
export function canonicalText(text: string) {
  return text.replace(/\r\n/g, "\n").normalize("NFC");
}
