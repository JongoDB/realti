// PostgreSQL's UUID type does not constrain RFC version/variant bits. Keep the
// canonical input shape shared across deletion and restore, including old rows.
export const pgUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isPgUuid(value: unknown): value is string {
  return typeof value === "string" && pgUuidPattern.test(value);
}
