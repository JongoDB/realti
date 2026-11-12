import { describe, expect, it } from "vitest";
import { requestLimiter } from "../../lib/property-facts/transport";

describe("docs/specs/property-facts.md — chain request cap", () => {
  it("reserves a released slot for a queued request before a new caller can take it", async () => {
    const limited = requestLimiter();
    const signal = new AbortController().signal;
    const releases: (() => void)[] = [];
    const starts: number[] = [];
    const work = [0, 1, 2, 3].map(index => {
      const promise = new Promise<void>(resolve => { releases[index] = resolve; });
      return { promise, start: () => { starts.push(index); return promise; } };
    });
    const first = limited(work[0].start, signal);
    const second = limited(work[1].start, signal);
    const queued = limited(work[2].start, signal);
    const arriving = work[0].promise.then(() => limited(work[3].start, signal));
    releases[0]();
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      // The second request still holds its slot, so only one waiting request may start.
      expect(starts).toHaveLength(3);
    } finally {
      releases.forEach(release => release());
      await Promise.all([first, second, queued, arriving]);
    }
  });
});
