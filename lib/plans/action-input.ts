import type { Field } from "./read";

// Empty is unknown. Preserve malformed input for server validation, never coerce it to false/null.
export function fieldValue(field: Field, raw: string, event?: { at: string; zone: string }): unknown {
  if (raw === "") return null;
  if (field.type === "boolean") return raw === "yes" ? true : raw === "no" ? false : raw;
  if (field.type === "integer" || field.type === "money") return /^-?\d+$/.test(raw) ? Number(raw) : raw;
  if (field.type === "event") return { on: raw, at: event?.at || null, zone: event?.zone || null };
  return raw;
}
export function fieldText(field: Field, value: unknown): string {
  if (value == null) return "";
  if (field.type === "boolean") return value === true ? "yes" : "no";
  if (field.type === "event") return (value as { on: string }).on;
  return String(value);
}
