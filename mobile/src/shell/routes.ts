export { nativeRoute, nativeNavigationScript } from '../../../lib/native/routes';
export type { NativeRoute } from '../../../lib/native/routes';

export type HybridEntry = { kind: 'native' | 'web'; path: string };
export class HybridHistory {
  private entries: HybridEntry[] = [];
  current() { return this.entries.at(-1) ?? null; }
  previous() { return this.entries.at(-2) ?? null; }
  navigate(entry: HybridEntry, mode: 'push' | 'replace') {
    const current = this.current();
    if (current?.kind === entry.kind && current.path === entry.path) return;
    if (mode === 'replace' && this.entries.length) this.entries[this.entries.length - 1] = entry;
    else this.entries.push(entry);
  }
  back() {
    if (this.entries.length < 2) return null;
    this.entries.pop();
    return this.current();
  }
}
