import { parseAssistanceCatalog as reviewedCatalog } from "@/lib/assistance-programs/catalog";
import { describe, expect, it } from "vitest";

async function api() {
  const path = "../../lib/assistance-programs/catalog";
  const loaded = await import(path).catch(() => ({})) as Record<string, unknown>;
  expect(loaded.parseAssistanceCatalog, "strict reviewed catalogs are parsed independently of household facts").toBeTypeOf("function");
  return loaded as { parseAssistanceCatalog: (input: unknown, state?: string) => { state: string; records: unknown[]; countyLimits: unknown[] } };
}
const empty = { schemaVersion: 1, state: "PA", release: 1, records: [], countyLimits: [] };
describe("docs/specs/cash-to-close.md — strict public assistance catalogs", () => {
  it("accepts optional empty reviewed catalogs and rejects applicant attributes, including nested ones", async () => {
    const { parseAssistanceCatalog: parse } = await api();
    expect(parse(empty, "PA")).toEqual(empty);
    for (const personal of ["income", "householdSize", "age", "creditScore", "assets", "veteranStatus", "programInterests", "applicant"]) {
      expect(() => parse({ ...empty, [personal]: 1 })).toThrow();
    }
    expect(() => parse({ ...empty, state: "PA" }, "MD")).toThrow();
    expect(() => parse({ ...empty, release: 0 })).toThrow();
    expect(() => parse({ ...empty, schemaVersion: 2 })).toThrow();
    expect(() => parse(" ".repeat(262145))).toThrow();
  });
});

it("reviews all 67 county rows without treating the byte receipt as a normalized snapshot baseline", async () => {
  const { readFileSync } = await import("node:fs");
  const { parseAssistanceCatalog } = await api();
  const pa = parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"), "PA");
  expect(pa.countyLimits).toHaveLength(67);
  const rows = pa.countyLimits as { countyFips: string; purchasePriceLimitCents: number; incomeLimitOneTwoCents: number; incomeLimitThreePlusCents: number; sources: { reviewedSnapshotHash: string | null; rights: string }[] }[];
  expect(new Set(rows.map(row => row.countyFips)).size).toBe(67);
  expect(rows.reduce((sum, row) => sum + row.purchasePriceLimitCents, 0)).toBe(3_903_280_000);
  expect(rows.reduce((sum, row) => sum + row.incomeLimitOneTwoCents, 0)).toBe(807_040_000);
  expect(rows.reduce((sum, row) => sum + row.incomeLimitThreePlusCents, 0)).toBe(936_370_000);
  for (const source of rows.flatMap(row => row.sources)) expect(source).toMatchObject({ reviewedSnapshotHash: null, rights: "unknown" });
  const raw = reviewedCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
  for (const mutate of [
    () => ({ ...raw, records: [{ ...raw.records[0], income: 1000 }] }),
    () => ({ ...raw, countyLimits: [{ ...raw.countyLimits[0], householdSize: 2 }] }),
    () => ({ ...raw, records: [{ ...raw.records[0], sources: [{ ...raw.records[0].sources[0], applicant: { income: 1000 } }] }] }),
    () => ({ ...raw, countyLimits: [raw.countyLimits[0], raw.countyLimits[0]] }),
    () => ({ ...raw, countyLimits: [{ ...raw.countyLimits[0], countyFips: "24101" }] }),
  ]) expect(() => parseAssistanceCatalog(mutate())).toThrow();
});

it("reuses RULES source URL guards even while retention rights are pending", async () => {
  const { readFileSync } = await import("node:fs");
  const { parseAssistanceCatalog: parse } = await api();
  const raw = reviewedCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
  const item = raw.records[0], source = item.sources[0];
  for (const url of ["https://www.phfa.org/reference?token=PRIVATE", "https://www.parealtors.org/forms/member.pdf", "https://www.phfa.org/%20reference"]) {
    expect(() => parse({ ...raw, countyLimits: [], records: [{ ...item, sources: [{ ...source, url }] }] })).toThrow();
  }
});
