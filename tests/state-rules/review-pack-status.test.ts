import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { importStatePack, readImportedPacks } from "../../lib/state-rules/packs";
import { hashText, ruleContentHash, type Rule, type StatePack } from "../../lib/state-rules/model";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import { actorId, historicalDatabase, publicPack, resetStorage } from "./storage-fixtures";

let db: PGlite;
const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email };
const confirmRule = async (...args: Parameters<typeof import("../../lib/state-rules/review").confirmRule>) => (await import("../../lib/state-rules/review")).confirmRule(...args);
const setRuleStatus = async (...args: Parameters<typeof import("../../lib/state-rules/review").setRuleStatus>) => (await import("../../lib/state-rules/review")).setRuleStatus(...args);
const apply = (pack: StatePack) => importStatePack(pack, {
  apply: true, databaseUrl: "postgresql://localhost/isolated-test", importedBy: actorId, connect: async () => db,
});
beforeEach(async () => { db = await resetStorage(); });
afterEach(async () => { await db?.close(); });

async function currentEvidence(pack: StatePack) {
  for (const source of pack.sources) {
    await db.query(`UPDATE rule_sources SET health='healthy',last_success_at=now()-interval '1 minute',next_due_at=now()+interval '1 day' WHERE source_id=$1`, [source.sourceId]);
    await db.query(`INSERT INTO rule_source_observations (source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision)
      VALUES ($1,$2,now()-interval '1 minute',now()-interval '1 minute','success','allowed')`, [source.sourceId, source.snapshots[0].hash]);
  }
}
async function checked(pack: StatePack, rule = pack.rules[0]) {
  await currentEvidence(pack);
  const evidence = await evidenceForRule(db, rule, pack);
  expect(evidence.ok).toBe(true);
  if (!evidence.ok) throw new Error(evidence.code);
  await db.query(`INSERT INTO rule_checks (rule_id,version,stage,content_hash,evidence_hash,result,findings)
    VALUES ($1,$2,'check',$3,$4,'pass','[]')`, [rule.ruleId, rule.version, ruleContentHash(rule), evidence.evidenceHash]);
}
async function confirmed(pack: StatePack) {
  await checked(pack);
  expect(await confirmRule(db, actor, { ruleId: pack.rules[0].ruleId, version: 1, expectedRevision: 1, basis: "Reviewed exact public evidence" }, env)).toEqual({ ok: true, revision: 2 });
}
async function loadedRule(version = 1): Promise<Rule> {
  const rule = (await readImportedPacks(db)).flatMap(pack => pack.rules).find(rule => rule.version === version);
  expect(rule).toBeDefined();
  return rule!;
}

describe("docs/specs/state-rules.md: imported rule status and independent-check authority", () => {
  it("seeds a new imported version as AI-drafted with one import event", async () => {
    const pack = publicPack();
    await apply(pack);
    expect((await db.query("SELECT status,verification_badge,revision,confirmed_by FROM rule_status_projection")).rows).toEqual([
      { status: "AI-drafted", verification_badge: "AI-drafted", revision: 1, confirmed_by: null },
    ]);
    expect((await db.query("SELECT next_status,actor_kind,revision FROM rule_status_events")).rows).toEqual([
      { next_status: "AI-drafted", actor_kind: "import", revision: 1 },
    ]);
  });

  it("replay cannot clear a warning, add a status event, or grant file-claimed confirmation", async () => {
    const pack = publicPack();
    await apply(pack);
    expect(await setRuleStatus(db, actor, { ruleId: pack.rules[0].ruleId, version: 1, expectedRevision: 1, action: "needs-re-check", reason: "Owner found conflicting wording" }, env)).toEqual({ ok: true, revision: 2 });
    pack.rules[0].status = "Confirmed";
    pack.rules[0].lastVerifiedAt = new Date().toISOString();
    pack.rules[0].reviewer = { userId: actorId, displayName: "File claim", confirmedAt: new Date().toISOString(), basis: "File claim" };
    await apply(pack);
    expect(await loadedRule()).toMatchObject({ status: "needs-re-check", reviewer: null, lastVerifiedAt: null });
    expect((await db.query("SELECT revision,status FROM rule_status_projection")).rows).toEqual([{ revision: 2, status: "needs-re-check" }]);
    expect((await db.query("SELECT id FROM rule_status_events")).rows).toHaveLength(2);
  });

  it("reads database confirmation only for the exact loaded and checked version", async () => {
    const pack = publicPack();
    await apply(pack);
    await confirmed(pack);
    expect(await loadedRule()).toMatchObject({ status: "Confirmed", reviewer: { userId: actorId, basis: "Reviewed exact public evidence" } });
    expect((await loadedRule()).lastVerifiedAt).not.toBeNull();
    const next = structuredClone(pack);
    next.release++;
    next.rules[0].version++;
    next.rules[0].statement = "Ask your agent to review the forms and applicable exceptions.";
    await apply(next);
    expect(await loadedRule(2)).toMatchObject({ status: "AI-drafted", reviewer: null, lastVerifiedAt: null });
    expect(await loadedRule()).toMatchObject({ status: "Confirmed" });
    const { readImportedRuleChecks } = await import("../../lib/state-rules/packs");
    expect((await readImportedRuleChecks(db)).map(check => check.version)).toEqual([1]);
  });

  it.each(["overdue", "failed", "blocked", "changed"])("reads a checked confirmation with %s evidence as needs-re-check", async condition => {
    const pack = publicPack();
    await apply(pack);
    await confirmed(pack);
    if (condition === "overdue") await db.query("UPDATE rule_sources SET last_success_at=now()-(interval_days+1)*interval '1 day'");
    if (condition === "failed") await db.query("UPDATE rule_sources SET health='failed'");
    if (condition === "blocked") await db.query("UPDATE rule_sources SET health='blocked'");
    if (condition === "changed") {
      // Another successful observation can invalidate the old dependency even
      // before the invalidation scheduler has written a status event.
      const text = `${pack.sources[0].snapshots[0].text}\n\nUpdated unquoted public context.`;
      const hash = hashText(text);
      await db.query(`INSERT INTO rule_source_snapshots (source_id,hash,normalized_text,fetched_at,page_map)
        VALUES ($1,$2,$3,now(),'[]')`, [pack.sources[0].sourceId, hash, text]);
      await db.query(`INSERT INTO rule_source_observations (source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision)
        VALUES ($1,$2,now(),now(),'success','allowed')`, [pack.sources[0].sourceId, hash]);
    }
    const rule = await loadedRule();
    expect(rule.status).toBe("needs-re-check");
    expect(rule.reviewer?.basis).toBe("Reviewed exact public evidence");
    expect(rule.lastVerifiedAt).not.toBeNull();
    // Reading cannot clear the original verification history or claim a new
    // successful check from an import/failed crawl.
    expect((await db.query("SELECT status,revision FROM rule_status_projection")).rows).toEqual([{ status: "Confirmed", revision: 2 }]);
  });

  it("a fresh passing check never clears an owner's warning or revives retirement", async () => {
    const pack = publicPack();
    await apply(pack);
    await checked(pack);
    expect(await setRuleStatus(db, actor, { ruleId: pack.rules[0].ruleId, version: 1, expectedRevision: 1, action: "needs-re-check", reason: "Unresolved owner review" }, env)).toMatchObject({ ok: true });
    expect(await loadedRule()).toMatchObject({ status: "needs-re-check" });
    expect(await setRuleStatus(db, actor, { ruleId: pack.rules[0].ruleId, version: 1, expectedRevision: 2, action: "retire", reason: "Replaced after review" }, env)).toMatchObject({ ok: true });
    await apply(pack);
    expect(await loadedRule()).toMatchObject({ status: "retired" });
  });

  it("the importer remains compatible before migration 0023", async () => {
    await db.close();
    db = await historicalDatabase("0023_solid_bullseye.sql");
    await db.query(`INSERT INTO public."user" (id,email,email_verified,created_at,updated_at) VALUES ($1,$2,true,now(),now())`, [actorId, actor.email]);
    await apply(publicPack());
    expect(await loadedRule()).toMatchObject({ status: "AI-drafted", reviewer: null });
    await expect(apply(publicPack())).resolves.toMatchObject({ mode: "apply" });
    const { readImportedRuleChecks } = await import("../../lib/state-rules/packs");
    expect(await readImportedRuleChecks(db)).toEqual([]);
  });

  it("exposes a passing current check for a loaded draft without auto-confirming it", async () => {
    const pack = publicPack();
    await apply(pack);
    await checked(pack);
    const { readImportedRuleChecks } = await import("../../lib/state-rules/packs");
    expect(await readImportedRuleChecks(db)).toEqual([
      { ruleId: pack.rules[0].ruleId, version: 1, contentHash: ruleContentHash(pack.rules[0]), result: "pass" },
    ]);
    expect(await loadedRule()).toMatchObject({ status: "AI-drafted", reviewer: null });
    expect((await db.query("SELECT next_status FROM rule_status_events")).rows).toEqual([{ next_status: "AI-drafted" }]);
  });

  it("an unchecked draft grants no guidance check, and a later failed check invalidates an older pass", async () => {
    const pack = publicPack();
    await apply(pack);
    const { readImportedRuleChecks } = await import("../../lib/state-rules/packs");
    expect(await readImportedRuleChecks(db)).toEqual([]);
    expect(await loadedRule()).toMatchObject({ status: "AI-drafted", lastVerifiedAt: null });
    await checked(pack);
    await db.query(`INSERT INTO rule_checks (rule_id,version,stage,content_hash,evidence_hash,result,checked_at)
      VALUES ($1,1,'check',$2,$3,'mismatch',now()+interval '1 second')`, [pack.rules[0].ruleId, ruleContentHash(pack.rules[0]), "a".repeat(64)]);
    expect(await readImportedRuleChecks(db)).toEqual([]);
    expect(await loadedRule()).toMatchObject({ status: "needs-re-check" });
  });

  it("does not expose checks for review-only candidates, old evidence, or warned versions", async () => {
    const pack = publicPack();
    await apply(pack);
    await checked(pack);
    const { readImportedRuleChecks } = await import("../../lib/state-rules/packs");
    await db.query(`INSERT INTO rule_checks (rule_id,version,stage,content_hash,evidence_hash,result)
      VALUES ('TX.unloaded.candidate',1,'check',$1,$2,'pass')`, ["b".repeat(64), "c".repeat(64)]);
    expect(await readImportedRuleChecks(db)).toHaveLength(1);
    await db.query("UPDATE rule_sources SET last_success_at=now()-(interval_days+1)*interval '1 day'");
    expect(await readImportedRuleChecks(db)).toEqual([]);
    await db.query("UPDATE rule_sources SET last_success_at=now()-interval '1 minute'");
    await setRuleStatus(db, actor, { ruleId: pack.rules[0].ruleId, version: 1, expectedRevision: 1, action: "needs-re-check", reason: "Owner review pending" }, env);
    expect(await readImportedRuleChecks(db)).toEqual([]);
    expect(await readImportedRuleChecks(db, [pack])).toEqual([]);
  });

  it("uses the current public reviewer name and removes erased attribution without losing status", async () => {
    const pack = publicPack();
    await apply(pack);
    await db.query('UPDATE public."user" SET name=$2 WHERE id=$1', [actorId, "Public reviewer"]);
    await confirmed(pack);
    expect((await loadedRule()).reviewer?.displayName).toBe("Public reviewer");
    expect(JSON.stringify((await loadedRule()).reviewer)).not.toContain(actor.email);
    await db.query('DELETE FROM public."user" WHERE id=$1', [actorId]);
    const rule = await loadedRule();
    expect(rule).toMatchObject({ status: "Confirmed", reviewer: null });
    expect(rule.lastVerifiedAt).not.toBeNull();
    expect((await db.query("SELECT attribution,confirmed_at,basis FROM rule_status_projection")).rows[0]).toMatchObject({ attribution: "erased", basis: "Reviewed exact public evidence" });
  });

  it("the server guidance loader supplies independently checked imported drafts to the engine", async () => {
    const pack = publicPack();
    await apply(pack);
    await checked(pack);
    const { drizzle } = await import("drizzle-orm/pglite");
    const { loadGenerationEvidence } = await import("../../lib/plans/evidence");
    const evidence = await drizzle(db).transaction(tx => loadGenerationEvidence(tx as unknown as Parameters<typeof loadGenerationEvidence>[0], "TX"));
    expect(evidence.checks).toEqual([
      { ruleId: pack.rules[0].ruleId, version: 1, contentHash: ruleContentHash(pack.rules[0]), result: "pass" },
    ]);
    expect(evidence.packs[0].rules[0]).toMatchObject({ status: "AI-drafted", reviewer: null });
  });
});
