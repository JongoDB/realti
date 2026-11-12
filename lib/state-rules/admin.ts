import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Client } from "pg";
import { getSession } from "../auth";
import { getDb } from "../db/client";
import { ruleJobs, ruleSourceSnapshots, ruleSources, ruleUsage } from "../db/schema";
import { desc, inArray, sql } from "drizzle-orm";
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
  if(!origin || !process.env.BETTER_AUTH_URL || origin!==new URL(process.env.BETTER_AUTH_URL).origin) throw new IngestionError("origin_denied");
}
async function withDb<T>(work: (db:RulesConnection) => Promise<T>) {
  if(!process.env.DATABASE_URL) throw new IngestionError("database_unavailable");
  const db=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,query_timeout:35000});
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
export async function rulesOverview() {
  await requireRulesAdmin();
  const db=getDb();const live=liveFirecrawl(process.env);const period=new Date().toISOString().slice(0,7);
  const sources=await db.select().from(ruleSources).orderBy(ruleSources.sourceId);
  const jobs=await db.select().from(ruleJobs).orderBy(desc(ruleJobs.createdAt)).limit(30);
  const snapshots=await db.select({sourceId:ruleSourceSnapshots.sourceId,hash:ruleSourceSnapshots.hash,text:ruleSourceSnapshots.normalizedText,fetchedAt:ruleSourceSnapshots.fetchedAt,pages:ruleSourceSnapshots.pageMap}).from(ruleSourceSnapshots).orderBy(desc(ruleSourceSnapshots.fetchedAt)).limit(30);
  const [usage]=await db.select({used:sql<number>`coalesce(sum(case when ${ruleUsage.settledAt} is null then ${ruleUsage.reservedCredits} else ${ruleUsage.actualCredits} end),0)::integer`}).from(ruleUsage).where(sql`${ruleUsage.provider}='firecrawl' AND ${ruleUsage.period}=${period}`);
  const reservations=jobs.length?await db.select().from(ruleUsage).where(inArray(ruleUsage.jobId,jobs.map(j=>j.id))):[];
  return {sources,jobs,reservations,snapshots:snapshots.map(s=>({...s,pages:pageNumbers(s.pages)})),usage:usage.used,cap:live.cap,enabled:live.enabled,period};
}

export async function settlePublicReservation(input:unknown) {
  await requireRulesAdmin();await requireRulesOrigin();
  const value=z.strictObject({jobId:z.uuid(),credits:z.number().int().min(0).max(2147483647)}).parse(input);
  await withDb(db=>settleReservation(db,value.jobId,value.credits,new Date()));
}
