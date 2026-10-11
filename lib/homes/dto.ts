export function mapInt8(value: string | number | bigint | null | undefined): number | null {
  if (value == null) return null;
  const numeric = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric;
}

export function mapDecimal(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric;
}

export function userProvenance(value: unknown): Record<string, "user"> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const provenance: Record<string, "user"> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === "user") provenance[key] = "user";
  }
  return provenance;
}
