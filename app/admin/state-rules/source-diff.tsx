import type { ReactNode } from "react";
import { reviewCopy as copy } from "@/lib/copy/state-rules";
import { buildSourceDiff, type QuoteRange, type SourceDiffInput } from "@/lib/state-rules/source-diff";

function highlighted(text: string, offset: number, ranges: QuoteRange[]) {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(0, range.start - offset), end = Math.min(text.length, range.end - offset);
    if (end <= start) continue;
    if (start > cursor) nodes.push(text.slice(cursor, start));
    nodes.push(<mark key={`${start}:${end}`} className="bg-brand-tint text-ink">{text.slice(start, end)}</mark>);
    cursor = end;
  }
  nodes.push(text.slice(cursor));
  return nodes;
}
export function SourceDiff({ diff }: { diff: SourceDiffInput }) {
  const model = buildSourceDiff(diff);
  return <details className="mt-3 min-w-0">
    <summary className="min-h-11 cursor-pointer py-3 font-semibold text-brand">{copy.sourceDiff}: {diff.sourceId}</summary>
    {model.unavailable ? <p className="mb-3 text-sm">{copy.sourceDiffUnavailable}</p> : null}
    {model.quoteNeedsReview ? <p className="mb-3 text-sm">{copy.sourceQuoteChanged}</p> : null}
    {model.simplified ? <p className="mb-3 text-sm text-muted">{copy.diffSimplified}</p> : null}
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">{([
      { side: "old", label: copy.oldSource, hash: diff.oldHash, text: diff.oldText, ranges: model.oldRanges },
      { side: "new", label: copy.newSource, hash: diff.newHash, text: diff.newText, ranges: model.newRanges },
    ] as const).map(source => <section key={source.side} className="min-w-0">
      <h4 className="font-semibold">{source.label}</h4><p className="break-all font-mono text-xs">{source.hash}</p>
      {source.text === null ? <p className="mt-2 text-sm">{copy.notOnFile}</p> : <div role="group" aria-label={`${source.label}: ${diff.sourceId}`} tabIndex={0} className="mt-2 max-h-80 overflow-auto rounded-control border border-line p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
        {model.unavailable ? <pre className="whitespace-pre-wrap break-words font-mono text-xs [overflow-wrap:anywhere]"><span>{highlighted(source.text, 0, source.ranges)}</span></pre> : model.blocks.filter(block => source.side === "old" ? block.kind !== "added" : block.kind !== "removed").map((block, index) => <div key={index} className="mb-2 last:mb-0">
          <p className="text-xs font-semibold">{block.kind === "added" ? copy.added : block.kind === "removed" ? copy.removed : copy.unchanged}</p>
          <pre className="whitespace-pre-wrap break-words font-mono text-xs [overflow-wrap:anywhere]"><span>{highlighted(block.text, (source.side === "old" ? block.oldStart : block.newStart)!, source.ranges)}</span></pre>
        </div>)}
      </div>}
    </section>)}</div>
  </details>;
}
