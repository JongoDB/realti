import { canonicalJson, type Rule } from "./model";
import { sourceParagraphs } from "./review-evidence";
import { pageNumbers } from "./source-text";

export type QuoteRange = { start: number; end: number };
export type SourceQuoteSpan = QuoteRange & { sourceId: string; snapshotHash: string; quote: string };
export type SourceDiffInput = {
  sourceId: string; oldHash: string; newHash: string;
  oldText: string | null; newText: string | null; quotes?: SourceQuoteSpan[];
};
export type DiffBlock = { kind: "unchanged" | "removed" | "added"; text: string; oldStart: number | null; newStart: number | null };

// Locator rules match the evidence reader. Offsets always address the exact
// canonical snapshot's UTF-16 string, including physical PDF page boundaries.
export function citationRange(text: string, quote: string, locator: { section: string; page: number | null }, pageMap: unknown): QuoteRange | null {
  if (!quote) return null;
  const paragraphs = sourceParagraphs(text);
  const selector = /^paragraphs ([1-9]\d*)-([1-9]\d*)$/.exec(locator.section);
  let lower = 0, upper = text.length;
  if (selector) {
    const first = Number(selector[1]), last = Number(selector[2]);
    if (last < first || !paragraphs[first - 1] || !paragraphs[last - 1]) return null;
    lower = paragraphs[first - 1].start; upper = paragraphs[last - 1].end;
  }
  if (locator.page !== null) {
    if (!pageNumbers(pageMap).includes(locator.page)) return null;
    if (Array.isArray(pageMap) && pageMap.some(page => typeof page === "object" && page !== null)) {
      const page = pageMap.find(page => page && typeof page === "object" && page.page === locator.page);
      if (!page || !Number.isInteger(page.start) || !Number.isInteger(page.end) || page.start < 0 || page.end > text.length || page.end < page.start) return null;
      lower = Math.max(lower, page.start); upper = Math.min(upper, page.end);
    }
  }
  const start = text.indexOf(quote, lower), end = start + quote.length;
  if (start < lower || end > upper || (!selector && text.indexOf(quote, start + 1) !== -1)) return null;
  return { start, end };
}

function merged(ranges: QuoteRange[]): QuoteRange[] {
  const result: QuoteRange[] = [];
  for (const range of ranges.sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = result.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else result.push({ ...range });
  }
  return result;
}
function validQuotes(input: SourceDiffInput, hash: string, text: string | null) {
  if (text === null) return [];
  return (input.quotes ?? []).filter(span => span.sourceId === input.sourceId && span.snapshotHash === hash && typeof span.quote === "string" && span.quote.length > 0
    && Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.end > span.start && span.end <= text.length && text.slice(span.start, span.end) === span.quote);
}

// Work is bounded even for a one-megabyte snapshot with many short lines. The
// fallback retains all text, with a coarser pair of complete changed sections.
function lineDiff(before: string, after: string) {
  const blocks: DiffBlock[] = [];
  let oldOffset = 0, newOffset = 0;
  function emit(kind: DiffBlock["kind"], text: string) {
    if (!text) return;
    const previous = blocks.at(-1);
    if (previous?.kind === kind) previous.text += text;
    else blocks.push({ kind, text, oldStart: kind === "added" ? null : oldOffset, newStart: kind === "removed" ? null : newOffset });
    if (kind !== "added") oldOffset += text.length;
    if (kind !== "removed") newOffset += text.length;
  }
  const lineCount = (text: string) => { let count = 1; for (let i = 0; i < text.length; i++) if (text[i] === "\n") count++; return count; };
  if (lineCount(before) > 10_000 || lineCount(after) > 10_000) {
    if (before === after) { emit("unchanged", before); return { blocks, simplified: false }; }
    emit("removed", before); emit("added", after); return { blocks, simplified: true };
  }
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const old = lines(before), next = lines(after);
  let prefix = 0, suffix = 0;
  while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++;
  while (suffix < old.length - prefix && suffix < next.length - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  emit("unchanged", old.slice(0, prefix).join(""));
  const left = old.slice(prefix, old.length - suffix), right = next.slice(prefix, next.length - suffix);
  const width = right.length + 1, cells = (left.length + 1) * width;
  const simplified = cells > 250_000;
  if (simplified) { emit("removed", left.join("")); emit("added", right.join("")); }
  else {
    const lengths = new Uint32Array(cells);
    for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) {
      lengths[i * width + j] = left[i] === right[j] ? lengths[(i + 1) * width + j + 1] + 1 : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
    let i = 0, j = 0;
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) { emit("unchanged", left[i++]); j++; }
      else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) emit("removed", left[i++]);
      else emit("added", right[j++]);
    }
    while (i < left.length) emit("removed", left[i++]);
    while (j < right.length) emit("added", right[j++]);
  }
  emit("unchanged", old.slice(old.length - suffix).join(""));
  return { blocks, simplified };
}

export function buildSourceDiff(input: SourceDiffInput) {
  const oldQuotes = validQuotes(input, input.oldHash, input.oldText);
  const oldRanges = merged(oldQuotes.map(({ start, end }) => ({ start, end })));
  const newRanges = validQuotes(input, input.newHash, input.newText).map(({ start, end }) => ({ start, end }));
  let quoteNeedsReview = false;
  if (input.newText !== null) for (const quote of new Set(oldQuotes.map(span => span.quote))) {
    const start = input.newText.indexOf(quote);
    if (start === -1 || input.newText.indexOf(quote, start + 1) !== -1) quoteNeedsReview = true;
    else newRanges.push({ start, end: start + quote.length });
  }
  const unavailable = input.oldText === null || input.newText === null;
  return { oldRanges, newRanges: merged(newRanges), quoteNeedsReview, unavailable,
    ...(unavailable ? { blocks: [] as DiffBlock[], simplified: false } : lineDiff(input.oldText!, input.newText!)),
  };
}

export function ruleFieldChanges(currentRule: Rule | null, candidate: Rule | null) {
  if (!candidate) return [];
  const runtime = new Set(["status", "lastVerifiedAt", "reviewer"]);
  const fields = [...new Set([...Object.keys(currentRule ?? {}), ...Object.keys(candidate)])].filter(field => !runtime.has(field)).sort() as (keyof Rule)[];
  return fields.flatMap(field => canonicalJson(currentRule?.[field]) === canonicalJson(candidate[field]) ? [] : [{ field, before: currentRule?.[field], after: candidate[field] }]);
}
