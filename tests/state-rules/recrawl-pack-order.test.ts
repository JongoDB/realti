import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJson, statePackSchema } from "../../lib/state-rules/model";
import { immutablePack, importStatePack, readImportedPacks } from "../../lib/state-rules/packs";
import { importRecrawlFixture } from "../ui/recrawl-fixture-pack";
import { actorId, resetStorage } from "./storage-fixtures";

const databaseUrl = "postgresql://localhost/isolated-recrawl-order-fixture";
const quote = "Public evidence requires written notice.";

describe("docs/specs/state-rules.md — recrawl CLI fixture declarations do not collide across pack order", () => {
  let db: PGlite | undefined;
  afterEach(async () => { await db?.close(); db = undefined; });

  it.each(["PA3 first", "recrawl first"] as const)("imports actual PA3 and the exact CLI's PA/MD recrawl packs on one canonical database: %s", async order => {
    db = await resetStorage();
    const client = db;
    const candidate = statePackSchema.parse(JSON.parse(readFileSync(new URL("../../data/state-packs/PA/3.json", import.meta.url), "utf8")));
    const original = canonicalJson(immutablePack(candidate));
    const recrawls: Awaited<ReturnType<typeof importRecrawlFixture>>[] = [];
    const importCandidate = () => importStatePack(candidate, {
      apply: true, databaseUrl, importedBy: actorId, connect: async () => client,
    });
    const importRecrawls = async () => {
      for (const [index, state] of ["PA", "MD"].entries()) {
        const suffix = index === 0 ? "00000000-0000-4000-8000-000000000201" : "00000000-0000-4000-8000-000000000202";
        recrawls.push(await importRecrawlFixture(client, actorId, {
          state: state as "PA" | "MD", sourceId: `recrawl-unique-${suffix}`, ruleId: `${state}.recrawl.unique.${suffix}`,
          oldText: `${quote}\n\nOld unquoted agency paragraph.\n\nPERMITTED_SNAPSHOT_${suffix}`, quote,
          release: 1_900_000_030 + index, databaseUrl,
        }));
      }
    };
    if (order === "PA3 first") { await importCandidate(); await importRecrawls(); }
    else { await importRecrawls(); await importCandidate(); }

    const loaded = await readImportedPacks(client);
    expect(loaded).toHaveLength(3);
    expect(loaded.map(pack => `${pack.state}:${pack.release}`).sort()).toEqual(["MD:1900000031", "PA:1900000030", "PA:3"]);
    const storedCandidate = loaded.find(pack => pack.state === "PA" && pack.release === 3);
    expect(storedCandidate).toBeDefined();
    expect(canonicalJson(immutablePack(storedCandidate!))).toBe(original);
    expect(recrawls.map(value => value.pack.rules[0].ruleId)).toEqual([
      "PA.recrawl.unique.00000000-0000-4000-8000-000000000201",
      "MD.recrawl.unique.00000000-0000-4000-8000-000000000202",
    ]);
    // This public-notice task references only national home.state. It must not
    // register unrelated TX period/funding/attestation declarations in PA/MD.
    expect(recrawls.map(value => value.pack.facts)).toEqual([[], []]);
    expect((await client.query("SELECT result FROM rule_checks")).rows).toEqual([]);
  });
});
