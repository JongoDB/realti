import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PGlite } from "@electric-sql/pglite";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { hashText, ruleContentHash, type Rule } from "../../lib/state-rules/model";
import { ruleReviewOverview } from "../../lib/state-rules/review-queue";
import { RuleReviewPanel } from "../../app/admin/state-rules/review-panel";
import { elements } from "../helpers/html";
import { draftRule } from "../../lib/state-rules/ai";
import { MemoryRuleAI } from "../../lib/state-rules/providers/memory-ai";
vi.mock("../../app/admin/state-rules/review-actions",()=>({ruleReviewAction:vi.fn()}));

const actor = { userId: actorId, email: "owner@example.invalid" };
const env = { RULES_ADMIN_EMAIL: actor.email };
const now = new Date("2026-11-26T12:00:00Z");

describe("docs/specs/state-rules.md — RLT-39 bounded owner review overview", () => {
  let db: PGlite;
  afterEach(async () => { vi.restoreAllMocks(); await db?.close(); });

  it("keeps ten changed 500 KB sources out of the overview payload", async () => {
    db = await resetStorage();
    const pack = publicPack();
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db });
    const oldText = "Public fixture source.\n\n".padEnd(500_000, "."), newText = `${oldText.slice(0, -20)}Changed public text.`;
    const oldHash = hashText(oldText), newHash = hashText(newText);
    for (let index = 0; index < 10; index++) {
      const sourceId = `large-fixture-${index}`;
      await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,interval_days,next_due_at,last_success_at,health)
        SELECT $1,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,30,$2,$3,'healthy' FROM rule_sources WHERE source_id=$4`, [sourceId, new Date("2026-12-26T12:00:00Z"), now, pack.sources[0].sourceId]);
      for (const [hash, text] of [[oldHash, oldText], [newHash, newText]]) await db.query(
        "INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES ($1,$2,$3,$4,$5,'[]')", [sourceId, hash, text, pack.sources[0].url, now]);
      await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,$3,$3,'success','allowed')", [sourceId, newHash, now]);
      await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,context,source_diff_ids) VALUES ($1,1,'source_changed',$2,$3,$4)", [pack.rules[0].ruleId, crypto.randomUUID(), JSON.stringify({ sourceId, oldHash, newHash }), JSON.stringify([{ sourceId, oldHash, newHash }])]);
    }
    const overview = await ruleReviewOverview(db, actor, env, now);
    expect(Buffer.byteLength(JSON.stringify(overview))).toBeLessThan(200_000);
    expect(JSON.stringify(overview)).not.toContain(oldText);
    expect(JSON.stringify(overview)).not.toContain(newText);
    const api = await import("../../lib/state-rules/review-queue");
    const selectedId = overview.queue[0].id;
    const selected = await api.ruleReviewItem(db, actor, selectedId, env, now);
    expect(selected?.sourceDiffs).toEqual([expect.objectContaining({ oldText, newText })]);
    const source = overview.sources.find(value => value.sourceId === "large-fixture-0")!;
    expect(source.paragraphCount).toBeNull();
    expect((await api.ruleReviewSource(db, actor, source, env, now))?.paragraphCount).toBe(2);
    await db.query("UPDATE rule_review_items SET state='resolved' WHERE id=$1", [selectedId]);
    const query=vi.spyOn(db,"query");
    expect(await api.ruleReviewItem(db, actor, selectedId, env, now)).toBeNull();
    expect(query.mock.calls.some(([sql])=>sql.includes("rule_source_snapshots"))).toBe(false);
    query.mockClear();
    const stranger = { ...actor, email: "not-owner@example.invalid" };
    await expect(api.ruleReviewItem(db, stranger, selectedId, env, now)).rejects.toThrow("not_found");
    await expect(api.ruleReviewRule(db, stranger, {ruleId:pack.rules[0].ruleId,version:1}, env, now)).rejects.toThrow("not_found");
    await expect(api.ruleReviewSource(db, stranger, source, env, now)).rejects.toThrow("not_found");
    expect(query).not.toHaveBeenCalled();
  });

  it("links the real retarget and compares its exact parent version instead of the latest loaded pin", async () => {
    db = await resetStorage(); const pack = publicPack(), original = pack.rules[0];
    const options = { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: actorId, connect: async () => db };
    await importStatePack(pack, options);
    await importStatePack({ ...pack, release: 2, rules: [{ ...original, version: 2, statement: "Different version two public statement." }] }, options);
    const root = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate) VALUES ($1,1,'source_changed',$2,$3) RETURNING id", [original.ruleId, crypto.randomUUID(), JSON.stringify(original)])).rows[0].id;
    const context = { schemaVersion: 1, state: pack.state, facts: pack.facts, calendars: pack.calendars, countyTimeZones: pack.countyTimeZones,
      origin: "recheck", recheck: { parentRuleId: original.ruleId, parentVersion: 1, parentRevision: 1, parentContentHash: ruleContentHash(original), sourceId: pack.sources[0].sourceId,
        oldHash: pack.sources[0].snapshots[0].hash, newHash: pack.sources[0].snapshots[0].hash, transitionKey: "fixture-transition", sourceReviewItemId: root } };
    const candidate = { ...original, version: 3 };
    const id = (await db.query<{ id: string }>("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,candidate,context,content_hash) VALUES ($1,3,'candidate',$2,$3,$4,$5) RETURNING id", [original.ruleId, crypto.randomUUID(), JSON.stringify(candidate), JSON.stringify(context), ruleContentHash(candidate)])).rows[0].id;
    const overview = await ruleReviewOverview(db, actor, env, now);
    expect.soft(overview.queue.find(item => item.id === root)?.proposalItemId).toBe(id);
    const api = await import("../../lib/state-rules/review-queue");
    expect(api.ruleReviewItem).toBeTypeOf("function");
    const detail = await api.ruleReviewItem(db, actor, id, env, now);
    expect(detail?.currentRule?.version).toBe(1);
    expect(detail?.currentRule?.statement).toBe(original.statement);
    await db.query("UPDATE rule_review_items SET context=jsonb_set(context,'{recheck,parentVersion}','\"invalid\"') WHERE id=$1", [id]);
    expect((await api.ruleReviewItem(db, actor, id, env, now))?.currentRule).toBeNull();
  });

  it("paginates closed summaries by 25 and keeps off-page privacy and closed-state controls global", async () => {
    db = await resetStorage();
    await db.query(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,state,created_at)
      SELECT 'PA.public.fixture',1,'source_changed','closed-'||n,'resolved',$1::timestamptz+n*interval '1 second' FROM generate_series(1,26) n`, [now]);
    await db.query("INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,context,state) VALUES ('PA.public.fixture',1,'initial_drafting_closed','closed-pa','{\"state\":\"PA\"}','resolved')");
    await db.query(`INSERT INTO rule_review_items(rule_id,version,cause,dedupe_key,created_at)
      SELECT 'PA.public.fixture',1,CASE WHEN n=27 THEN 'privacy_evidence' ELSE 'source_changed' END,'pending-'||n,$1::timestamptz+n*interval '1 second' FROM generate_series(1,27) n`, [now]);
    const first = await ruleReviewOverview(db, actor, env, now);
    expect(first.queue).toHaveLength(25); expect(first.history).toHaveLength(25);
    expect(first.pagination).toMatchObject({ hasMore: true, historyHasMore: true });
    expect(first.live.disabledReasons).toContain("privacy_evidence");
    expect(first.budgets.initial.closedStates).toContain("PA");
    const second = await ruleReviewOverview(db, actor, env, now, { page: 2, historyPage: 2 });
    expect(second.queue).toHaveLength(2); expect(second.history).toHaveLength(1);
    expect(second.history![0].id).not.toBe(first.history![0].id);
    const api = await import("../../lib/state-rules/review-queue");
    expect(api.ruleReviewItem).toBeTypeOf("function");
    expect(await api.ruleReviewItem(db, actor, first.history![0].id, env, now)).toBeNull();
  });

  it("bounds the draft picker to the latest 30 current snapshot metadata entries",async()=>{
    db=await resetStorage();const text="Public fixture paragraph.";
    for(let n=0;n<33;n++){
      const id=`picker-${String(n).padStart(2,"0")}`,retrieved=new Date(+now-n*1000);
      const body=`${text} ${n}`,hash=hashText(body);
      await db.query(`INSERT INTO rule_sources(source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path,interval_days,last_success_at,next_due_at,health)
        VALUES ($1,'https://example.gov/','Public fixture','public_government','Permitted fixture','example.gov','/',30,$2,$3,'healthy')`,[id,retrieved,new Date(+now+30*86400000)]);
      await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES ($1,$2,$3,'https://example.gov/',$4,'[]')",[id,hash,body,retrieved]);
      await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,$3,$3,'success','allowed')",[id,hash,retrieved]);
    }
    const overview=await ruleReviewOverview(db,actor,env,now);
    expect(overview.sources).toHaveLength(30);
    expect(overview.sources.map(source=>source.sourceId)).toEqual(Array.from({length:30},(_,n)=>`picker-${String(n).padStart(2,"0")}`));
    expect(JSON.stringify(overview)).not.toContain(text);
    const api=await import("../../lib/state-rules/review-queue"),sourceId="picker-32",snapshotHash=hashText(`${text} 32`);
    const selected=await api.ruleReviewSource(db,actor,{sourceId,snapshotHash},env,now);
    expect(selected?.current).toBe(true);
    const html=renderToStaticMarkup(createElement(RuleReviewPanel,{view:overview,filters:{},selectedSource:selected}));
    const options=elements(html,"label").filter(label=>label.html.includes('type="checkbox"'));
    expect(options).toHaveLength(30);expect(options.map(option=>option.text)).toContain(sourceId);
    const replacement="Changed public fixture paragraph.",replacementHash=hashText(replacement);
    await db.query("INSERT INTO rule_source_snapshots(source_id,hash,normalized_text,final_url,fetched_at,page_map) VALUES ($1,$2,$3,'https://example.gov/',$4,'[]')",[sourceId,replacementHash,replacement,now]);
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) VALUES ($1,$2,$3,$3,'success','allowed')",[sourceId,replacementHash,now]);
    await db.query("UPDATE rule_sources SET last_success_at=$2 WHERE source_id=$1",[sourceId,now]);
    const historical=await api.ruleReviewSource(db,actor,{sourceId,snapshotHash},env,now);
    expect(historical?.current).toBe(false);
    const next=await ruleReviewOverview(db,actor,env,now);
    const staleHtml=renderToStaticMarkup(createElement(RuleReviewPanel,{view:next,filters:{},selectedSource:historical}));
    expect(elements(staleHtml,"fieldset")[0].html).not.toContain(snapshotHash);
    const candidate:Rule={...publicPack().rules[0],ruleId:"PA.fixture.picker",scope:{state:"PA"},appliesWhen:{eq:["home.state","PA"]},effectiveAt:"as_of",
      citations:[{sourceId,snapshotHash,quote:`${text} 32`,locator:{section:"paragraphs 1-1",page:null}}]};
    const ai=new MemoryRuleAI({candidate,result:"pass",findings:[],path:"anthropic_zdr"});
    const live={...env,RULES_LIVE_ENABLED:"true",RULES_AI_RETENTION_PATH:"anthropic_zdr",RULES_AI_RETENTION_VERIFIED:"true",ANTHROPIC_API_KEY:"synthetic-never-live",RULES_AI_INITIAL_BUDGET_USD:"150",RULES_AI_MONTHLY_BUDGET_USD:"20"};
    const result=await draftRule(db,actor,{requestId:crypto.randomUUID(),brief:{ruleId:candidate.ruleId,version:1,state:"PA",topic:candidate.topic,phase:candidate.phase,askRole:candidate.askRole,effectKind:candidate.effect.kind,facts:[]},budgetBucket:"initial",selections:[{sourceId,snapshotHash,firstParagraph:1,lastParagraph:1}]},live,ai,now);
    expect(result).toMatchObject({ok:false,code:"evidence_stale"});expect(ai.calls).toEqual([]);
  });
});
