import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { ruleContentHash } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

describe("docs/specs/state-rules.md: independent check and owner review", () => {
  let db: PGlite;
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { await db?.close(); });

  it("state-rules.md: a mismatched rule cannot become Confirmed", async () => {
    const { confirmRule } = await import("../../lib/state-rules/review");
    const pack = publicPack();
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    const rule = pack.rules[0];
    await db.query(`INSERT INTO rule_checks
      (rule_id,version,stage,content_hash,evidence_hash,result,findings)
      VALUES ($1,$2,'check',$3,$4,'mismatch',$5)`,
    [rule.ruleId, rule.version, ruleContentHash(rule), "a".repeat(64), JSON.stringify([{ field: "statement", finding: "The claim exceeds the permitted quote.", spans: [] }])]);
    const result = await confirmRule(db, { userId: actorId, email: "owner@example.invalid" }, {
      ruleId: rule.ruleId, version: rule.version, expectedRevision: 1, basis: "Reviewed the public quote.",
    }, { RULES_ADMIN_EMAIL: "owner@example.invalid" });
    expect(result).toMatchObject({ ok: false, code: "check_not_passed" });
    expect((await db.query("SELECT status FROM rule_status_projection WHERE rule_id=$1 AND version=$2", [rule.ruleId, rule.version])).rows).toEqual([{ status: "AI-drafted" }]);
    expect((await db.query("SELECT id FROM rule_status_events WHERE next_status='Confirmed'")).rows).toEqual([]);
  });
});
