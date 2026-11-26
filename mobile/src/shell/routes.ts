export { nativeRoute, nativeNavigationScript } from '../../../lib/native/routes';
export type { NativeRoute } from '../../../lib/native/routes';

export type HybridEntry = { kind: 'native' | 'web'; path: string };
export type HistoryPosition = { documentId: string; position: number };
export class HybridHistory {
  private entries: { entry: HybridEntry; stamp?: HistoryPosition }[] = [];
  private cursor = -1;
  current() { return this.entries[this.cursor]?.entry ?? null; }
  previous() { return this.entries[this.cursor - 1]?.entry ?? null; }
  private previousPageIndex() {
    const current = this.current();
    let index = this.cursor - 1;
    // Web sheets and photo viewers keep their physical history positions, but
    // their same-URL entries don't create another page for the native Back bar.
    while (index >= 0 && this.entries[index].entry.kind === current?.kind && this.entries[index].entry.path === current.path) index--;
    return index;
  }
  previousPage() { return this.entries[this.previousPageIndex()]?.entry ?? null; }
  backPage() {
    const index = this.previousPageIndex();
    if (index < 0) return null;
    this.cursor = index;
    return this.current();
  }
  positionOf(stamp: HistoryPosition) { return this.entries.findIndex(value => value.stamp?.documentId === stamp.documentId && value.stamp.position === stamp.position); }
  direction(stamp: HistoryPosition) {
    const index = this.positionOf(stamp);
    return index < 0 ? null : index < this.cursor ? 'back' : index > this.cursor ? 'forward' : 'stay';
  }
  traverse(stamp: HistoryPosition) {
    const index = this.positionOf(stamp);
    if (index < 0) return null;
    this.cursor = index;
    return this.current();
  }
  forwardPosition(path: string): HistoryPosition | null {
    return this.entries.slice(this.cursor + 1).find(value => value.entry.kind === 'web' && value.entry.path === path && value.stamp)?.stamp ?? null;
  }
  navigate(entry: HybridEntry, mode: 'push' | 'replace', stamp?: HistoryPosition) {
    const current = this.current();
    if (current?.kind === entry.kind && current.path === entry.path && (!stamp || this.direction(stamp) === 'stay')) return;
    // A physical slot can be replaced after crossing a native-only entry.
    // Its stamp belongs to the new logical entry, never both old and new ones.
    if (stamp) {
      const previous = this.positionOf(stamp);
      if (previous >= 0 && previous !== this.cursor) delete this.entries[previous].stamp;
    }
    if (mode === 'replace' && this.cursor >= 0) this.entries[this.cursor] = { entry, stamp };
    else { this.entries.splice(this.cursor + 1); this.entries.push({ entry, stamp }); this.cursor = this.entries.length - 1; }
    if (this.entries.length > 50) { const removed = this.entries.length - 50; this.entries.splice(0, removed); this.cursor -= removed; }
  }
  restore(entry: HybridEntry) {
    const index = this.entries.findLastIndex(value => value.entry.kind === entry.kind && value.entry.path === entry.path);
    if (index >= 0) this.cursor = index;
    else this.navigate(entry, 'replace');
  }
  back() {
    if (this.cursor < 1) return null;
    this.cursor--;
    return this.current();
  }
  forward() {
    if (this.cursor + 1 >= this.entries.length) return null;
    this.cursor++;
    return this.current();
  }
}
