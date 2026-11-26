import { afterEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { actorId,publicPack,resetStorage } from "./storage-fixtures";
import { importStatePack } from "../../lib/state-rules/packs";
import { ruleReviewOverview,ruleReviewSource } from "../../lib/state-rules/review-queue";
const actor={userId:actorId,email:"owner@example.invalid"},env={RULES_ADMIN_EMAIL:actor.email};
describe("docs/specs/state-rules.md — review 2 metadata-only source inventory",()=>{
  let db:PGlite;
  afterEach(async()=>{vi.restoreAllMocks();await db?.close();});
  it("does not scan snapshot text for paragraph counts until a source is selected",async()=>{
    db=await resetStorage();const pack=publicPack(),source=pack.sources[0],now=new Date();
    await importStatePack(pack,{apply:true,databaseUrl:"postgresql://fixture@localhost/fixture",importedBy:actorId,connect:async()=>db});
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$1,next_due_at=$2",[now,new Date(+now+30*86400000)]);
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) VALUES ($1,$2,'success',$3,$3,'allowed')",[source.sourceId,source.snapshots[0].hash,now]);
    const query=vi.spyOn(db,"query"),overview=await ruleReviewOverview(db,actor,env,now);
    expect(overview.sources).toHaveLength(1);
    expect(query.mock.calls.some(([sql])=>/regexp_matches|normalized_text/.test(sql))).toBe(false);
    expect(overview.sources[0].paragraphCount).toBeNull();
    const selected=await ruleReviewSource(db,actor,overview.sources[0],env,now);
    expect(selected?.paragraphCount).toBeGreaterThan(0);
    expect(query.mock.calls.some(([sql])=>sql.includes("normalized_text"))).toBe(true);
  });
});
