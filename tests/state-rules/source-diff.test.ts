import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { hashText, ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { exportRuleCandidate, ruleReviewOverview } from "../../lib/state-rules/review-queue";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email };
const now = new Date("2026-11-26T12:00:00Z");

describe("docs/specs/state-rules.md — RLT-39 owner snapshot diff projection", () => {
  let db: PGlite;
  const pack = publicPack(), source = pack.sources[0], original = pack.rules[0];
  const oldText = source.snapshots[0].text, oldHash = source.snapshots[0].hash;
  beforeEach(async () => {
    db = await resetStorage();
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
  });
  afterEach(async () => { await db?.close(); });

  async function item(newHash: string, candidate: Rule | null = null) {
    const context = { schemaVersion: 1, state: pack.state, facts: pack.facts, calendars: pack.calendars, countyTimeZones: pack.countyTimeZones };
    return (await db.query<{ id: string }>(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash,source_diff_ids)
      VALUES ($1,$2,'source_changed',$3,$4,$5,$6,$7) RETURNING id`, [original.ruleId, candidate?.version ?? original.version, crypto.randomUUID(), candidate ? JSON.stringify(candidate) : null,
      JSON.stringify(context), candidate ? ruleContentHash(candidate) : null, JSON.stringify([{ sourceId: source.sourceId, oldHash, newHash }])])).rows[0].id;
  }
  async function diff(id: string) {
    const view = await ruleReviewOverview(db, actor, env, now);
    return view.queue.find(row => row.id === id)!.sourceDiffs;
  }

  it("projects exact old and proposed citation spans bound to their own snapshot and locator", async () => {
    const proposedQuote = "A newly cited public sentence.";
    const newText = `😀 Changed introduction.\n\n${oldText}\n\n${proposedQuote}`, newHash = hashText(newText);
    await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES ($1,$2,$3,$4,$5,'[]')", [source.sourceId, newHash, newText, source.url, now]);
    const candidate = { ...original, version: 2, citations: [
      { sourceId: source.sourceId, snapshotHash: newHash, quote: proposedQuote, locator: { section: "public text", page: null } },
      { ...original.citations[0], locator: { section: "paragraphs 999-999", page: null } },
    ] };
    const projected = (await diff(await item(newHash, candidate)))[0];
    expect(projected).toMatchObject({ sourceId: source.sourceId, oldHash, newHash, oldText, newText });
    const oldQuote = original.citations[0].quote, oldStart = oldText.indexOf(oldQuote), newStart = newText.indexOf(proposedQuote);
    expect(projected.quotes).toEqual([
      { sourceId: source.sourceId, snapshotHash: oldHash, quote: oldQuote, start: oldStart, end: oldStart + oldQuote.length },
      { sourceId: source.sourceId, snapshotHash: newHash, quote: proposedQuote, start: newStart, end: newStart + proposedQuote.length },
    ]);
    for (const quote of projected.quotes!) expect((quote.snapshotHash === oldHash ? oldText : newText).slice(quote.start, quote.end)).toBe(quote.quote);
  });

  it("retains an unavailable pair without leaking unpermitted text and guards owner access before queries", async () => {
    const id = await item("f".repeat(64));
    await db.query("UPDATE rule_review_items SET context=$2 WHERE id=$1", [id, JSON.stringify({ redraftRequired: true })]);
    expect((await ruleReviewOverview(db, actor, env, now)).queue.find(row => row.id === id)?.redraftRequired).toBe(true);
    expect(await diff(id)).toEqual([expect.objectContaining({ sourceId: source.sourceId, oldText, newText: null })]);
    const deniedSource = "denied-diff-source", deniedText = "DO NOT PROJECT UNPERMITTED SNAPSHOT", deniedHash = hashText(deniedText);
    await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,interval_days,next_due_at,health)
      SELECT $1,canonical_url,publisher,'unknown',permission_notes,allowed_host,allowed_path,interval_days,next_due_at,health FROM rule_sources WHERE source_id=$2`, [deniedSource, source.sourceId]);
    await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES ($1,$2,$3,$4,$5,'[]')", [deniedSource, deniedHash, deniedText, source.url, now]);
    await db.query("UPDATE rule_review_items SET source_diff_ids=$2 WHERE id=$1", [id, JSON.stringify([{ sourceId: deniedSource, oldHash: deniedHash, newHash: "f".repeat(64) }])]);
    const denied = await diff(id);
    expect(denied).toEqual([expect.objectContaining({ oldText: null, newText: null, quotes: [] })]);
    expect(JSON.stringify(denied)).not.toContain(deniedText);
    const query = vi.fn();
    await expect(ruleReviewOverview({ query }, { ...actor, email: "stranger@example.invalid" }, env, now)).rejects.toThrow("not_found");
    expect(query).not.toHaveBeenCalled();
  });

  it("preserves typed recheck provenance for owner review but never exports operational context in a pack", async () => {
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$2", [now, new Date("2026-12-25T12:00:00Z")]);
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,$3,$3,'success','allowed')", [source.sourceId, oldHash, now]);
    const candidate = { ...original, version: 2 };
    const id = await item(oldHash, candidate);
    const provenance = { origin: "recheck", recheck: { parentRuleId: original.ruleId, parentVersion: 1, parentRevision: 2, transitionKey: "source-transition", sourceId: source.sourceId, oldHash, newHash: oldHash, parentContentHash: ruleContentHash(original), sourceReviewItemId: crypto.randomUUID() } };
    await db.query("UPDATE rule_review_items SET cause='candidate',context=context || $2::jsonb WHERE id=$1", [id, JSON.stringify(provenance)]);
    const view = await ruleReviewOverview(db, actor, env, now);
    const context = view.queue.find(row => row.id === id)!.context;
    expect(context).toMatchObject(provenance);
    const evidence = await evidenceForRule(db, candidate, context!, now);
    expect(evidence.ok).toBe(true); if (!evidence.ok) throw new Error(evidence.code);
    await db.query("INSERT INTO rule_checks(review_item_id,rule_id,version,stage,content_hash,evidence_hash,result) VALUES ($1,$2,2,'check',$3,$4,'pass')", [id, original.ruleId, ruleContentHash(candidate), evidence.evidenceHash]);
    const exported = await exportRuleCandidate(db, actor, { itemId: id, expectedRevision: 1, release: 2 }, env, now);
    expect(exported).toMatchObject({ ok: true }); if (!exported.ok) throw new Error(exported.code);
    expect(exported.pack).not.toHaveProperty("origin"); expect(exported.pack).not.toHaveProperty("recheck");
    expect(exported.pack.rules[0].version).toBe(2);
  });
});
