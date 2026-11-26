import { ingestionTransaction, type RulesConnection } from "./persistence";
import { IngestionError, type Source } from "./source-types";

// docs/specs/state-rules.md: uncertain billing retains its reservation; retries wait 24h or owner settlement.
export const uncertainIngestionCooldownMs=24*60*60*1000;

export function liveFirecrawl(env: Readonly<Record<string,string|undefined>>) {
  const raw=env.RULES_FIRECRAWL_CREDIT_CAP ?? "0";
  const cap=/^\d+$/.test(raw) ? Number(raw):0;
  return { enabled: env.RULES_LIVE_ENABLED === "true" && !!env.FIRECRAWL_API_KEY?.trim() && Number.isSafeInteger(cap) && cap>0, cap };
}
// The caller owns the transaction. Expiry never releases uncertain reserved spend.
export async function expireIngestionLeases(db: RulesConnection, sourceId: string, now: Date): Promise<void> {
  await db.query("UPDATE rule_jobs SET state='failed',error_code='lease_expired',finished_at=lease_until,lease_until=NULL WHERE job_type='ingest' AND source_id=$1 AND state='leased' AND lease_until<=$2",[sourceId,now]);
}
export async function reserveIngestion(db: RulesConnection, source: Source, key: string, credits: number, cap: number, live: boolean, now: Date, expectedLastAttemptAt?: string|null) {
  return ingestionTransaction(db,async () => {
    const {rows:sourceRows}=await db.query<{last_attempt_at:Date|null}>("SELECT last_attempt_at FROM rule_sources WHERE source_id=$1 FOR UPDATE",[source.sourceId]);
    if(expectedLastAttemptAt!==undefined && (sourceRows[0]?.last_attempt_at ? new Date(sourceRows[0].last_attempt_at).toISOString():null)!==expectedLastAttemptAt) throw new IngestionError("stale_source");
    await expireIngestionLeases(db,source.sourceId,now);
    const cooldown=await db.query("SELECT j.id FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE j.job_type='ingest' AND j.source_id=$1 AND u.settled_at IS NULL AND j.state IN ('failed','uncertain') AND coalesce(j.finished_at,j.created_at)>$2",[source.sourceId,new Date(now.getTime()-uncertainIngestionCooldownMs)]);
    if(cooldown.rows.length) return {ok:false as const,code:"billing_cooldown"};
    const active=await db.query("SELECT id FROM rule_jobs WHERE job_type='ingest' AND source_id=$1 AND state='leased' AND lease_until>$2",[source.sourceId,now]);
    if(active.rows.length) return {ok:false as const,code:"billing_or_job_pending"};
    const old=await db.query<{id:string;state:string}>("SELECT id,state FROM rule_jobs WHERE job_type='ingest' AND idempotency_key=$1",[key]);
    if (old.rows.length) return {ok:false as const,code:"already_attempted"};
    // Reservations are counted for their original UTC month, even after a
    // timeout or month boundary. Unknown billing remains counted even after a separately reserved retry.
    const period=now.toISOString().slice(0,7);
    if (live) {
      const usage=await db.query<{used:string}>("SELECT COALESCE(sum(CASE WHEN settled_at IS NULL THEN reserved_credits ELSE actual_credits END),0) AS used FROM rule_usage WHERE provider='firecrawl' AND budget_bucket='monthly' AND period=$1",[period]);
      if (Number(usage.rows[0].used)+credits>cap) {
        const queued=await db.query<{id:string}>("INSERT INTO rule_jobs (job_type,idempotency_key,source_id,state,error_code,created_at) VALUES ('ingest',$1,$2,'postponed','budget_exhausted',$3) RETURNING id",[key,source.sourceId,now]);
        return {ok:false as const,code:"budget_exhausted",jobId:queued.rows[0].id};
      }
    }
    const {rows}=await db.query<{id:string;attempts:number}>("INSERT INTO rule_jobs (job_type,idempotency_key,source_id,state,attempts,lease_until,started_at,created_at) VALUES ('ingest',$1,$2,'leased',1,$3,NULL,$4) RETURNING id,attempts",[key,source.sourceId,new Date(now.getTime()+120000),now]);
    const jobId=rows[0].id;
    await db.query("INSERT INTO rule_usage (job_id,provider,budget_bucket,period,reserved_credits,reserved_at) VALUES ($1,$2,'monthly',$3,$4,$5)",[jobId,live?"firecrawl":"memory",period,credits,now]);
    await db.query("UPDATE rule_sources SET last_attempt_at=$2 WHERE source_id=$1",[source.sourceId,now]);
    return {ok:true as const,jobId,attempt:rows[0].attempts};
  });
}
export async function settleIngestion(db: RulesConnection, jobId: string, credits: number|null, state: "succeeded"|"failed"|"postponed", code: string|null, now: Date) {
  const settled=await db.query("UPDATE rule_usage u SET actual_credits=$2,settled_at=$3 FROM rule_jobs j WHERE u.job_id=$1 AND j.id=u.job_id AND j.job_type='ingest' RETURNING u.job_id",[jobId,credits,credits===null?null:now]);
  if(!settled.rows.length)throw new IngestionError("reservation_not_uncertain");
  await db.query("UPDATE rule_jobs SET state=$2,error_code=$3,finished_at=$4,lease_until=NULL WHERE id=$1 AND job_type='ingest'",[jobId,credits===null?"uncertain":state,code,now]);
}
export async function hostDelay(db: RulesConnection, source: Source, jobId: string, delayMs: number, now: Date) {
  try {return await ingestionTransaction(db, async () => {
    const {rows}=await db.query<{latest:Date|null}>("SELECT max(j.started_at) AS latest FROM rule_jobs j JOIN rule_sources s ON s.source_id=j.source_id WHERE j.job_type='ingest' AND s.allowed_host=$1 AND j.id<>$2",[source.allowedHost,jobId]);
    if(delayMs>0 && rows[0]?.latest && new Date(rows[0].latest).getTime()+delayMs>now.getTime()) return true;
    // Admission and the start timestamp share the ingestion lock across admin
    // and scheduler connections. Completed attempts still consume rolling rate;
    // expired leases release concurrency, never their uncertain credit reserve.
    const {rows:usage}=await db.query<{starts:string;in_flight:string}>(`SELECT
      count(*) FILTER (WHERE started_at>$2) AS starts,
      count(*) FILTER (WHERE state='leased' AND lease_until>$3) AS in_flight
      FROM rule_jobs WHERE job_type='ingest' AND id<>$1 AND started_at IS NOT NULL`,
      [jobId,new Date(now.getTime()-60000),now]);
    if(Number(usage[0].starts)>=8) throw new IngestionError("rate_limited");
    if(Number(usage[0].in_flight)>=2) throw new IngestionError("concurrency_limited");
    const claim=await db.query("UPDATE rule_jobs SET started_at=$2 WHERE id=$1 AND state='leased' AND lease_until>$2 RETURNING id",[jobId,now]);
    if(!claim.rows.length)throw new IngestionError("lease_lost");
    return false;
  });}catch(error){
    if(error&&typeof error==="object"&&"code" in error&&error.code==="55P03")throw new IngestionError("ingestion_busy");
    throw error;
  }
}

export async function settleReservation(db:RulesConnection,jobId:string,credits:number,now:Date) {
  if(!Number.isInteger(credits)||credits<0||credits>2147483647) throw new IngestionError("invalid_credits");
  return ingestionTransaction(db,async()=>{
    const {rows}=await db.query<{state:string;lease_until:Date|null;settled_at:Date|null;error_code:string|null}>("SELECT j.state,j.lease_until,j.error_code,u.settled_at FROM rule_jobs j JOIN rule_usage u ON u.job_id=j.id WHERE j.id=$1 AND j.job_type='ingest' FOR UPDATE OF j,u",[jobId]);
    const row=rows[0];
    if(!row||row.settled_at||!(row.state==='uncertain'||row.state==='failed'||(row.state==='leased'&&row.lease_until&&new Date(row.lease_until)<=now))) throw new IngestionError("reservation_not_uncertain");
    await settleIngestion(db,jobId,credits,"failed",row.state==="leased"?"lease_expired":row.error_code ?? "billing_settled",now);
  },false);
}
