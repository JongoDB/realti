import "server-only";
import { getEnv } from "../env";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Client } from "pg";
import { getSession } from "../auth";
import { getDb } from "../db/client";
import { ruleJobs, ruleSourceSnapshots, ruleSources, ruleUsage } from "../db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { rulePdfMaxPages } from "../limits";
import {pageNumbers} from "./source-text";
import { settleReservation, liveFirecrawl } from "./jobs";
import { FirecrawlSourceIngestor } from "./providers/firecrawl";
import { createPreflight } from "./source-preflight";
import { IngestionError } from "./source-types";
import { ingestSource, registerSource } from "./sources";
import type { RulesConnection } from "./persistence";

export async function requireRulesAdmin() {
  const session=await getSession();
  if(!session) redirect("/login?callbackUrl=%2Fadmin%2Fstate-rules");
  const email=process.env.RULES_ADMIN_EMAIL?.trim().toLowerCase();
  if(!email || !z.email().safeParse(email).success || session.user.email.trim().toLowerCase()!==email) notFound();
  return session;
}
export async function requireRulesOrigin() {
  const origin=(await headers()).get("origin");
  const env=getEnv();
  if(!origin || origin!==new URL(env.BETTER_AUTH_URL).origin) throw new IngestionError("origin_denied");
}
export async function withDb<T>(work: (db:RulesConnection) => Promise<T>) {
  const env=getEnv();
  const db=new Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:35000});
  await db.connect();try{return await work(db);}finally{await db.end();}
}
const registration=z.strictObject({
  sourceId:z.string(),canonicalUrl:z.url(),publisher:z.string(),permissionNotes:z.string(),
  rights:z.enum(["public_government","permitted_public"]),maxPdfPages:z.number().int().min(1).max(50).nullable(),intervalDays:z.number().int().min(1).max(365),
});
export async function registerPublicSource(input:unknown) {
  await requireRulesAdmin();await requireRulesOrigin();
  const value=registration.parse(input);const url=new URL(value.canonicalUrl);
  await withDb((db) => registerSource(db,{...value,allowedHost:url.hostname,allowedPath:url.pathname}));
}
const ingestRequest=z.strictObject({sourceId:z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),requestId:z.uuid(),expectedLastAttemptAt:z.iso.datetime().nullable()});
export async function ingestPublicSource(input:unknown) {
  await requireRulesAdmin();await requireRulesOrigin();
  const value=ingestRequest.parse(input);
  if(!liveFirecrawl(process.env).enabled) return {status:"disabled" as const,code:"live_disabled"};
  return withDb(async (db) => ingestSource(db,value.sourceId,{
    env:process.env,now:new Date(),idempotencyKey:`admin:${value.requestId}`,expectedLastAttemptAt:value.expectedLastAttemptAt,
    ingestor:new FirecrawlSourceIngestor(process.env),preflight:createPreflight(),
  }));
}
export async function rulesOverview(query:{sourcePage?:number;sourceId?:string}={}) {
  await requireRulesAdmin();
  const db=getDb();const live=liveFirecrawl(process.env);const period=new Date().toISOString().slice(0,7);
  const sourcePage=Number.isSafeInteger(query.sourcePage)&&query.sourcePage!>0?Math.min(query.sourcePage!,100000):1;
  const sourceRows=await db.select().from(ruleSources).orderBy(ruleSources.sourceId).limit(26).offset((sourcePage-1)*25);
  const parsedSource=z.string().regex(/^[A-Za-z0-9._-]{1,200}$/).safeParse(query.sourceId);
  const selectedSource=parsedSource.success?(sourceRows.find(source=>source.sourceId===parsedSource.data)??(await db.select().from(ruleSources).where(eq(ruleSources.sourceId,parsedSource.data)).limit(1))[0]??null):null;
  const sources=sourceRows.slice(0,25);
  const [{demand}]=await db.select({demand:sql<number>`coalesce(sum(coalesce(${ruleSources.maxPdfPages},${rulePdfMaxPages})+1),0)::integer`}).from(ruleSources);
  const jobs=selectedSource?await db.select().from(ruleJobs).where(and(eq(ruleJobs.jobType,"ingest"),eq(ruleJobs.sourceId,selectedSource.sourceId))).orderBy(desc(ruleJobs.createdAt)).limit(30):[];
  const snapshots=selectedSource?await db.select({sourceId:ruleSourceSnapshots.sourceId,hash:ruleSourceSnapshots.hash,fetchedAt:ruleSourceSnapshots.fetchedAt,pages:ruleSourceSnapshots.pageMap}).from(ruleSourceSnapshots).where(eq(ruleSourceSnapshots.sourceId,selectedSource.sourceId)).orderBy(desc(ruleSourceSnapshots.fetchedAt)).limit(30):[];
  const [usage]=await db.select({used:sql<number>`coalesce(sum(case when ${ruleUsage.settledAt} is null then ${ruleUsage.reservedCredits} else ${ruleUsage.actualCredits} end),0)::integer`}).from(ruleUsage).where(sql`${ruleUsage.provider}='firecrawl' AND ${ruleUsage.period}=${period}`);
  const reservations=jobs.length?await db.select().from(ruleUsage).where(inArray(ruleUsage.jobId,jobs.map(j=>j.id))):[];
  return {sources,selectedSource,sourcePagination:{page:sourcePage,hasMore:sourceRows.length>25},sourceDemand:demand,jobs,reservations,snapshots:snapshots.map(s=>({...s,pages:pageNumbers(s.pages)})),usage:usage.used,cap:live.cap,enabled:live.enabled,period};
}

export async function settlePublicReservation(input:unknown) {
  await requireRulesAdmin();await requireRulesOrigin();
  const value=z.strictObject({jobId:z.uuid(),credits:z.number().int().min(0).max(2147483647)}).parse(input);
  await withDb(db=>settleReservation(db,value.jobId,value.credits,new Date()));
}
