import { createHash } from "node:crypto";

export const SCAN_WRAP = "00000000-0000-0000-0000-000000000000";
export const SCAN_COMPLETE = "ffffffff-ffff-ffff-ffff-ffffffffffff";
type ScanRange = {
  phase: "suffix" | "prefix" | "complete";
  atLeast: string | null;
  after: string | null;
  before: string | null;
};

// PostgreSQL compares UUID bytes in big-endian order. Keep the digest's first
// 16 bytes intact, including version/variant bits: this is a boundary, not an ID.
export function notificationScanStart(batchOn: string): string {
  const hex = createHash("sha256").update(`notify-scan:${batchOn}`).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// The date-derived boundary makes the wrap phase recoverable from one UUID.
// Preference IDs are generated v4 UUIDs, so neither reserved marker is an ID.
export function notificationScanRange(start: string, cursor: string | null): ScanRange {
  if (cursor === SCAN_COMPLETE || (start === SCAN_WRAP && cursor === SCAN_WRAP)) {
    return { phase: "complete", atLeast: null, after: null, before: null };
  }
  if (cursor === null) return { phase: "suffix", atLeast: start, after: null, before: null };
  if (cursor === SCAN_WRAP || cursor < start) {
    return { phase: "prefix", atLeast: null, after: cursor === SCAN_WRAP ? null : cursor, before: start };
  }
  return { phase: "suffix", atLeast: null, after: cursor, before: null };
}
