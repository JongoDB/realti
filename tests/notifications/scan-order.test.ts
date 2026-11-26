import { describe, expect, it } from "vitest";
import { notificationScanRange, notificationScanStart, SCAN_COMPLETE, SCAN_WRAP } from "../../lib/notifications/scan-order";

const uuid = (hex: string) => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
const id = (value: string) => uuid(value.padEnd(32, "0"));
function scan(ids: string[], start: string, cursor: string | null = null, budget = Infinity) {
  const seen: string[] = [];
  for (let n = 0; n < ids.length + 3 && seen.length < budget; n++) {
    const range = notificationScanRange(start, cursor);
    if (range.phase === "complete") { cursor = SCAN_COMPLETE; break; }
    const next = ids.filter(value => (!range.atLeast || value >= range.atLeast) && (!range.after || value > range.after) && (!range.before || value < range.before)).sort()[0];
    cursor = next ?? (range.phase === "suffix" ? SCAN_WRAP : SCAN_COMPLETE);
    if (next) seen.push(next);
  }
  return { seen, cursor };
}

describe("docs/specs/notifications.md · RLT-166 deterministic daily scan rotation", () => {
  it.each([
    ["2026-11-25", "2e3a6b47-afe7-658e-5c86-9a3a1a67863f"],
    ["2026-11-26", "59a3d019-9910-9969-9e99-bdc625106446"],
    ["2026-01-01", "046bd716-a971-7190-b2bc-e3676a28633c"],
  ])("uses the first 16 SHA256 bytes in Postgres UUID order for %s", (day, expected) => {
    expect(notificationScanStart(day)).toBe(expected);
  });
  it.each([id("1"), id("4"), id("7"), SCAN_WRAP])("wraps once and visits each boundary preference exactly once from %s", start => {
    const ids = [id("2"), id("4"), id("6")];
    const result = scan(ids, start);
    expect(result.seen).toEqual([...ids.filter(value => value >= start), ...ids.filter(value => value < start)]);
    expect(new Set(result.seen).size).toBe(ids.length);
    expect(result.cursor).toBe(SCAN_COMPLETE);
  });
  it("resumes before and after wrapping without repeating the completed prefix of the daily order", () => {
    const ids = [id("2"), id("4"), id("6")], start = id("4");
    expect(scan(ids, start, id("4"))).toEqual({ seen: [id("6"), id("2")], cursor: SCAN_COMPLETE });
    expect(scan(ids, start, SCAN_WRAP)).toEqual({ seen: [id("2")], cursor: SCAN_COMPLETE });
    expect(scan(ids, start, id("2"))).toEqual({ seen: [], cursor: SCAN_COMPLETE });
    expect(scan(ids, start, SCAN_COMPLETE)).toEqual({ seen: [], cursor: SCAN_COMPLETE });
  });
  it("a nil start makes the prefix empty rather than restarting the full suffix", () => {
    expect(notificationScanRange(SCAN_WRAP, SCAN_WRAP).phase).toBe("complete");
    expect(scan([], SCAN_WRAP).cursor).toBe(SCAN_COMPLETE);
  });
  it("with a 50% daily budget, no preference misses more than 70% of 30 rotating dates", () => {
    const ids = Array.from({ length: 50 }, (_, n) => uuid((((BigInt(n) + 1n) * ((1n << 128n) - 1n)) / 51n).toString(16).padStart(32, "0")));
    const served = new Map(ids.map(value => [value, 0]));
    for (let day = 1; day <= 30; day++) {
      const batchOn = new Date(Date.UTC(2026, 10, day)).toISOString().slice(0, 10);
      const selected = scan(ids, notificationScanStart(batchOn), null, 25);
      expect(selected.seen).toHaveLength(25);
      expect(new Set(selected.seen).size).toBe(25);
      for (const value of selected.seen) served.set(value, served.get(value)! + 1);
    }
    expect(Math.min(...served.values())).toBeGreaterThanOrEqual(9);
  });
});
