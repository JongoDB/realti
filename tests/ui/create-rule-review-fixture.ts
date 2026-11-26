import {Client} from "pg";
import {ruleContentHash,statePackSchema} from "../../lib/state-rules/model";
import {importStatePack} from "../../lib/state-rules/packs";
import {evidenceForRule} from "../../lib/state-rules/review-evidence";
import tx from "../fixtures/state-packs/TX/1.json";
import {databaseUrl,dbPort} from "./env.mjs";
async function fixtureConnection() {
  const url=new URL(databaseUrl);
  if(url.hostname!=="127.0.0.1"||Number(url.port)!==dbPort||url.pathname!=="/postgres"||url.username!=="postgres")throw new Error("local review fixture required");
  const db=new Client({connectionString:databaseUrl});await db.connect();return db;
}
async function checkedRuleFixture() {
  const db=await fixtureConnection();
  try {
    const owner=(await db.query<{id:string}>('SELECT id FROM public."user" WHERE email=$1',["buyer@example.com"])).rows[0];
    const suffix=crypto.randomUUID();
    const raw=structuredClone(tx);const selected=raw.rules.find(rule=>rule.ruleId==="TX.forms.review")!;
    selected.ruleId=`TX.owner.review.${suffix}`;
    const selectedSource=raw.sources.find(source=>source.sourceId==="trec-forms")!;
    const sourceId=`public-${suffix}`;selectedSource.sourceId=sourceId;
    selected.citations.forEach(citation=>{citation.sourceId=sourceId;});
    const pack=statePackSchema.parse({...raw,fixtureOnly:false,release:Math.floor(Math.random()*2000000000)+1,rules:[selected],sources:[selectedSource],calendars:[],countyTimeZones:[],coverage:{topics:[],taxes:[]}});
    await importStatePack(pack,{apply:true,databaseUrl,importedBy:owner.id,connect:async()=>db});
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now()-interval '1 second',next_due_at=now()+interval '30 days' WHERE source_id=$1",[sourceId]);
    await db.query("INSERT INTO rule_source_observations(source_id,status,snapshot_hash,attempted_at,retrieved_at,robots_decision) VALUES($1,'success',$2,now(),now(),'allowed')",[sourceId,pack.rules[0].citations[0].snapshotHash]);
    const context={schemaVersion:1 as const,state:pack.state,facts:pack.facts,calendars:pack.calendars,countyTimeZones:pack.countyTimeZones};
    const evidence=await evidenceForRule(db,pack.rules[0],context);
    if(!evidence.ok)throw new Error(`recorded review fixture: ${evidence.code}`);
    await db.query("INSERT INTO rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,findings) VALUES($1,1,'check',$2,$3,'pass','[]')",[selected.ruleId,ruleContentHash(pack.rules[0]),evidence.evidenceHash]);
    return {ruleId:selected.ruleId,quote:pack.rules[0].citations[0].quote};
  } finally {await db.end();}
}

if(process.env.E2E!=="1"||process.argv[2]!=="--apply")throw new Error("explicit local E2E fixture application required");
checkedRuleFixture().then(value=>process.stdout.write(JSON.stringify(value)+"\n")).catch(()=>{process.stderr.write("Local checked-rule fixture failed.\n");process.exitCode=1;});
