import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { hashText, ruleContentHash, statePackSchema, type StatePack } from "../../lib/state-rules/model";
import { importStatePack, importedRuleWarnings } from "../../lib/state-rules/packs";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import { confirmRule, passingRuleCheck, setRuleStatus } from "../../lib/state-rules/review";
import { exportRuleCandidate, ruleReviewRule } from "../../lib/state-rules/review-queue";

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email };
function calendarPack() {
  const pack = publicPack();
  const snapshot = pack.sources[0].snapshots[0];
  snapshot.text = `Synthetic test effective date: January 1, 2020. ${snapshot.text}`;
  snapshot.hash = hashText(snapshot.text);
  pack.rules[0].citations.forEach(c => { c.snapshotHash = snapshot.hash; });
  pack.rules[0].effectiveAt = { eventKey: "events.contractEffective" };
  pack.rules[0].effectiveFrom = "2020-01-01";
  pack.rules[0].effectiveDateBasis = "Synthetic test effective date: January 1, 2020.";
  pack.rules[0].effect = { kind: "period", anchor: "events.contractEffective", anchorChoice: null,
    offset: { days: 2, direction: "after" }, count: "business", includeAnchor: false,
    calendarId: "test.review-calendar", calendarVersion: 1, roll: "none", cutoff: null, zone: "property" };
  pack.calendars = [{ calendarId: "test.review-calendar", version: 1, weekendDays: [0, 6], holidays: [],
    coverageStart: "2026-01-01", coverageEnd: "2027-12-31", citations: pack.rules[0].citations }];
  return statePackSchema.parse(pack);
}

describe("docs/specs/state-rules.md: calendar import warnings gate owner review", () => {
  let db: PGlite;
  let pack: StatePack;
  const apply = (value: StatePack) => importStatePack(value, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
  beforeEach(async () => {
    db = await resetStorage(); pack = calendarPack(); await apply(pack);
    await db.exec("UPDATE rule_sources SET health='healthy',last_success_at=now()-interval '1 minute',next_due_at=now()+interval '1 day'");
    const source = pack.sources[0];
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,now()-interval '1 minute',now()-interval '1 minute','success','allowed')", [source.sourceId, source.snapshots[0].hash]);
    const evidence = await evidenceForRule(db, pack.rules[0], pack);
    expect(evidence.ok).toBe(true); if (!evidence.ok) throw new Error(evidence.code);
    await db.query("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result) VALUES ($1,1,'check',$2,$3,'pass')", [pack.rules[0].ruleId, ruleContentHash(pack.rules[0]), evidence.evidenceHash]);
    expect((await passingRuleCheck(db, pack.rules[0], pack)).ok).toBe(true);
  });
  afterEach(async () => { await db?.close(); });
  async function importChangedCalendar() {
    const next = structuredClone(pack); next.release = 2; next.rules = []; next.calendars[0].version = 2;
    next.calendars[0].holidays.push({ date: "2026-11-26", name: "Synthetic changed calendar" });
    await apply(next);
    expect(await importedRuleWarnings(db)).toHaveLength(1);
    return next;
  }

  it("blocks confirmation and the owner UI despite a current passing check against the old calendar", async () => {
    const before = (await db.query("SELECT * FROM rule_status_events")).rows;
    await importChangedCalendar();
    expect(await confirmRule(db, actor, { ruleId: pack.rules[0].ruleId, version: 1, expectedRevision: 1, basis: "A source-only pass cannot clear a changed calendar" }, env)).toEqual({ ok: false, code: "unresolved_finding" });
    const view = await ruleReviewRule(db, actor, {ruleId:pack.rules[0].ruleId,version:1}, env);
    expect(view).toMatchObject({ eligibleToConfirm: false, blockedReasons: ["unresolved_finding"] });
    expect((await db.query("SELECT status,revision FROM rule_status_projection")).rows).toEqual([{ status: "AI-drafted", revision: 1 }]);
    expect((await db.query("SELECT * FROM rule_status_events")).rows).toEqual(before);
  });

  it("blocks export and replay cannot clear the warning or manufacture a new check", async () => {
    const rule = pack.rules[0];
    const id = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES ($1,1,'candidate','calendar-export',$2,$3,$4) RETURNING id", [rule.ruleId, JSON.stringify(rule), JSON.stringify(pack), ruleContentHash(rule)])).rows[0].id;
    const input = { itemId: id, expectedRevision: 1, release: 3 };
    expect((await exportRuleCandidate(db, actor, input, env)).ok).toBe(true);
    const changed = await importChangedCalendar(); await apply(pack); await apply(changed);
    expect(await exportRuleCandidate(db, actor, input, env)).toEqual({ ok: false, code: "unresolved_finding" });
    expect(await importedRuleWarnings(db)).toHaveLength(1);
    expect((await db.query("SELECT id FROM rule_checks")).rows).toHaveLength(1);
  });

  it("cannot restore a warned version to AI-drafted after a calendar change", async () => {
    const target = { ruleId: pack.rules[0].ruleId, version: 1 };
    expect(await setRuleStatus(db, actor, { ...target, expectedRevision: 1, action: "needs-re-check", reason: "Owner requested review" }, env)).toEqual({ ok: true, revision: 2 });
    await importChangedCalendar();
    // Isolate the calendar warning from the newer needs-re-check fence: even a
    // new source-only pass cannot clear an exact-calendar-version change.
    const evidence=await evidenceForRule(db,pack.rules[0],pack);if(!evidence.ok)throw new Error(evidence.code);
    await db.query("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,checked_at) VALUES($1,1,'check',$2,$3,'pass',clock_timestamp())",[pack.rules[0].ruleId,ruleContentHash(pack.rules[0]),evidence.evidenceHash]);
    expect(await setRuleStatus(db, actor, { ...target, expectedRevision: 2, action: "restore-draft", reason: "The old-calendar pass is insufficient" }, env)).toEqual({ ok: false, code: "unresolved_finding" });
    expect((await db.query("SELECT status,revision FROM rule_status_projection")).rows).toEqual([{ status: "needs-re-check", revision: 2 }]);
  });
});
