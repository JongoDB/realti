export type DbTimestamp = string;
export type DigestWindow = { start: DbTimestamp; end: DbTimestamp; expiresAt: DbTimestamp; retentionFrom: DbTimestamp };
export class DigestScanInterrupted extends Error {
  constructor() { super("digest_scan_interrupted"); }
}
export function checkDigestScan(continueScan?: () => boolean) {
  if (continueScan && !continueScan()) throw new DigestScanInterrupted();
}
const day = 86400000;
const week = 7 * day;
export function digestWindow(value: DbTimestamp | Date): DigestWindow {
  const at = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(at)) throw new Error("digest_time_invalid");
  const date = new Date(at);
  const weekday = (date.getUTCDay() + 6) % 7;
  let end = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - weekday, 11, 45);
  if (end > at) end -= week;
  return { start: new Date(end - week).toISOString(), end: new Date(end).toISOString(),
    expiresAt: new Date(end + week).toISOString(), retentionFrom: new Date(end - 4 * week).toISOString() };
}
/** An event at a boundary belongs to the following half-open window. */
export function digestEventWindowEnd(at: DbTimestamp) { return digestWindow(at).expiresAt; }
export function timestampKey(value: DbTimestamp) {
  return value.replace(/(?:\.(\d+))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? "").padEnd(6, "0")}Z`);
}
export function latestTimestamp(...values: DbTimestamp[]) {
  return values.reduce((a, b) => timestampKey(a) >= timestampKey(b) ? a : b);
}
