// A small reader for server-rendered markup, so tests can assert text, names, and roles instead
// of raw HTML. It covers what renderToStaticMarkup emits for our components: double-quoted
// attributes and no comments. elements() matches the first closing tag, so ask only for tags
// that don't nest inside themselves (a, button, nav, li, p, html, body).

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decode(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, code: string) => {
    if (code.startsWith("#x") || code.startsWith("#X")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith("#")) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return named[code.toLowerCase()] ?? whole;
  });
}

// What a sighted reader sees: tags dropped, entities decoded, whitespace collapsed.
export function textContent(html: string) {
  return decode(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

// What a screen reader reads: aria-hidden subtrees dropped too.
function spokenText(html: string) {
  const hidden = /<(\w+)\b[^>]*\saria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g;
  return textContent(html.replace(hidden, " "));
}

function attributes(source: string) {
  const found: Record<string, string> = {};
  for (const [, name, value] of source.matchAll(/([^\s="'/>]+)(?:="([^"]*)")?/g)) found[name] = decode(value ?? "");
  return found;
}

export type Element = {
  attrs: Record<string, string>;
  // Inner markup, for looking inside.
  html: string;
  text: string;
  // Accessible name: aria-label, else the spoken text.
  name: string;
};

export function elements(html: string, tag: string): Element[] {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "g");
  return [...html.matchAll(pattern)].map(([, source, inner]) => {
    const attrs = attributes(source);
    return { attrs, html: inner, text: textContent(inner), name: attrs["aria-label"] ?? spokenText(inner) };
  });
}

export function links(html: string) {
  return elements(html, "a").map((link) => ({ name: link.name, href: link.attrs.href }));
}

export function buttonNames(html: string) {
  return elements(html, "button").map((button) => button.name);
}
