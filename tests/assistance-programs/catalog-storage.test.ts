import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseAssistanceCatalog } from "@/lib/assistance-programs/catalog";
import { createHash } from "node:crypto";
import { canonicalJson } from "@/lib/state-rules/model";
import countyHashes from "../fixtures/assistance-programs/pa-county-hashes.json";

describe("docs/specs/cash-to-close.md — RLT-169 reviewed catalog storage", () => {
  it("links K-DATE to the official program identified by the PHFA assistance index", () => {
    // 2026-11-26 assistance-index GET: HTTP 200, byte SHA-256
    // b2fbc2724901f53b321eeb32b87cee9a7f898a7828dc3e11f4204d83135b5414.
    const catalog = parseAssistanceCatalog(readFileSync("data/assistance-programs/PA.json", "utf8"));
    const record = catalog.records.find(program => program.name === "K-DATE");
    expect(record?.url).toBe("https://www.phfa.org/programs/assistance/kdate.aspx");
    expect(record?.fallbackUrl).not.toBe("https://www.phfa.org/programs/purchase/");
  });
  it("stores each source identity once with exact per-county citation locators", () => {
    const text = readFileSync("data/assistance-programs/PA.json", "utf8");
    const stored = JSON.parse(text);
    expect(stored.sourceDefinitions).toHaveLength(8);
    expect(new Set(stored.sourceDefinitions.map((source: { rulesSourceId: string }) => source.rulesSourceId)).size).toBe(8);
    expect(Buffer.byteLength(text)).toBeLessThan(131072);
    for (const record of [...stored.records, ...stored.countyLimits]) for (const source of record.sources) {
      expect(Object.keys(source).sort()).toEqual(["locator", "sourceId"]);
    }
    const catalog = parseAssistanceCatalog(text);
    expect(catalog.countyLimits).toHaveLength(67);
    // Frozen from main f13eaf2 before compaction, independently transcribed and
    // reviewed against all 67 Appendix A rows. Includes figures AND citations.
    for (const row of catalog.countyLimits) {
      expect(createHash("sha256").update(canonicalJson(row)).digest("hex"), row.countyFips)
        .toBe(countyHashes.countyCanonicalSha256ByFips[row.countyFips as keyof typeof countyHashes.countyCanonicalSha256ByFips]);
    }
    for (const mutate of [
      () => ({ ...stored, sourceDefinitions: [...stored.sourceDefinitions, stored.sourceDefinitions[0]] }),
      () => ({ ...stored, records: [{ ...stored.records[0], sources: [{ sourceId: "missing.reference", locator: "Page 1" }] }] }),
      () => ({ ...stored, records: [{ ...stored.records[0], sources: [{ ...stored.records[0].sources[0], rights: "permitted_public" }] }] }),
      () => ({ ...stored, sourceDefinitions: stored.sourceDefinitions.map((source: object) => ({ ...source, applicant: { income: 1 } })) }),
    ]) expect(() => parseAssistanceCatalog(mutate())).toThrow();
  });
});
