import { canonicalText } from "../source-text";
import type { FetchResult, Source, SourceIngestor, SourceLimits } from "../source-types";

// No keys or network. Injected only by callers using synthetic/local fixtures.
export class MemorySourceIngestor implements SourceIngestor {
  readonly kind = "memory";
  readonly calls: Array<{ source: Source; limits: SourceLimits }> = [];
  constructor(private result: FetchResult) {}
  async fetch(source: Source, limits: SourceLimits): Promise<FetchResult> {
    this.calls.push({ source: structuredClone(source), limits: { ...limits } });
    const result=structuredClone(this.result);
    if(result.ok) result.evidence.text=canonicalText(result.evidence.text);
    return result;
  }
}
