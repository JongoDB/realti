import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { parseEnv } from "../../lib/env-schema";
import { createTestDatabase } from "../helpers/db-snapshot.mjs";

const api=()=>import("../../lib/notifications/footer");
const address="123 Fictional Example Way & Suite 4, Test City, ZZ 00000";
const identity={senderOrigin:"https://realti.example",projectId:"prj_footer",generation:7};
const runtime=(ready:boolean|null=true)=>({...identity,digestFooterReady:ready,captureProtocol:1});

describe("docs/specs/notifications.md — server-only digest postal configuration",()=>{
  beforeEach(()=>{vi.stubEnv("VERCEL_ENV",undefined);vi.stubEnv("NOTIFY_POSTAL_ADDRESS",undefined);});
  afterEach(()=>vi.unstubAllEnvs());
  it.each([undefined,"","   ","\tFake address","Fake\naddress","Fake\raddress","Fake\u0000address","Fake\u007faddress","Fake\u0085address","Fake\u2028address","Fake\u2029address","Fake\u202eaddress","<b>Fake address</b>","Fake > address","x".repeat(501)])("rejects invalid or absent postal configuration %j without throwing",async value=>{
    // Node's real environment truncates NUL. Keep the literal fixture in an
    // ordinary in-memory env object so the parser receives every character.
    const original=process.env;
    Object.defineProperty(process,"env",{value:{...original,NOTIFY_POSTAL_ADDRESS:value}});
    try {
      const {configuredDigestFooter}=await api();
      expect(configuredDigestFooter()).toBeNull();
    } finally {Object.defineProperty(process,"env",{value:original});}
  });
  it("trims a valid single-line fake address and accepts the exact 500-character bound",async()=>{
    const {configuredDigestFooter}=await api();
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS",`  ${address}  `);expect(configuredDigestFooter()).toBe(address);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS","x".repeat(500));expect(configuredDigestFooter()).toBe("x".repeat(500));
  });
  it("invalid optional footer configuration never becomes an application boot requirement",async()=>{
    const {configuredDigestFooter}=await api();
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS","<private-invalid-address>");
    expect(()=>parseEnv(process.env)).not.toThrow();expect(configuredDigestFooter()).toBeNull();
    expect(readFileSync(new URL("../../.env.example",import.meta.url),"utf8")).toMatch(/^NOTIFY_POSTAL_ADDRESS=\s*$/m);
  });
  it("Preview reads the selected production flag and ignores its own local postal value",async()=>{
    const {digestFooterReady}=await api();vi.stubEnv("VERCEL_ENV","preview");
    vi.stubEnv("BETTER_AUTH_URL","https://preview.example.invalid");vi.stubEnv("VERCEL_PROJECT_ID","prj_preview");
    expect(digestFooterReady(runtime(true))).toBe(true);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS",address);expect(digestFooterReady(runtime(false))).toBe(false);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS","<invalid>");expect(digestFooterReady(runtime(true))).toBe(true);
    expect(digestFooterReady({...runtime(),captureProtocol:null})).toBe(false);
    expect(digestFooterReady({...runtime(),senderOrigin:null})).toBe(false);
    expect(digestFooterReady({...runtime(),projectId:null})).toBe(false);
    expect(digestFooterReady(null)).toBe(false);
  });
  it("production checks actual local configuration and selected identity even when the shared flag is stale",async()=>{
    const {digestFooterReady}=await api();vi.stubEnv("VERCEL_ENV","production");
    vi.stubEnv("BETTER_AUTH_URL",identity.senderOrigin);vi.stubEnv("VERCEL_PROJECT_ID",identity.projectId);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS",address);expect(digestFooterReady(runtime(false))).toBe(true);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS",undefined);expect(digestFooterReady(runtime(true))).toBe(false);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS",address);
    expect(digestFooterReady({...runtime(),captureProtocol:null})).toBe(false);
    expect(digestFooterReady({...runtime(),projectId:"prj_wrong"})).toBe(false);
    expect(digestFooterReady({...runtime(),senderOrigin:"https://other.example.invalid"})).toBe(false);
  });
});

describe("docs/specs/notifications.md — selected production publishes readiness only",()=>{
  let client:PGlite;let db:AppDatabase;let queries:{query:string;params:unknown[]}[];
  beforeEach(async()=>{
    client=await createTestDatabase();queries=[];
    db=drizzle(client,{schema,logger:{logQuery(query,params){queries.push({query,params});}}}) as unknown as AppDatabase;
    await client.query("INSERT INTO notification_runtime(id,sender_origin,project_id,generation,capture_protocol,capture_generation,capture_started_at) VALUES(1,$1,$2,$3,1,1,clock_timestamp())",[identity.senderOrigin,identity.projectId,identity.generation]);
    vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("BETTER_AUTH_URL",identity.senderOrigin);vi.stubEnv("VERCEL_PROJECT_ID",identity.projectId);vi.stubEnv("NOTIFY_POSTAL_ADDRESS",address);
  });
  afterEach(async()=>{vi.unstubAllEnvs();await client?.close();});
  async function state(){return (await client.query<Record<string,unknown>>("SELECT * FROM notification_runtime")).rows[0];}
  it("publishes true then false after removal, storing only a boolean without changing mail/capture health",async()=>{
    const {publishDigestFooterReadiness}=await api();const before=await state();
    expect(await db.transaction(tx=>publishDigestFooterReadiness(tx,identity))).toBe(true);
    expect(await state()).toEqual({...before,digest_footer_ready:true});
    expect(JSON.stringify(await state())).not.toContain(address);
    expect(JSON.stringify(queries)).not.toContain(address);
    vi.stubEnv("NOTIFY_POSTAL_ADDRESS",undefined);
    expect(await db.transaction(tx=>publishDigestFooterReadiness(tx,identity))).toBe(true);
    expect(await state()).toEqual({...before,digest_footer_ready:false});
  });
  it("refuses Preview and mismatched local identities before any SQL publication",async()=>{
    const {publishDigestFooterReadiness}=await api();const before=await state();
    vi.stubEnv("VERCEL_ENV","preview");
    expect(await db.transaction(tx=>publishDigestFooterReadiness(tx,identity))).toBe(false);
    vi.stubEnv("VERCEL_ENV","production");vi.stubEnv("VERCEL_PROJECT_ID","prj_other");
    expect(await db.transaction(tx=>publishDigestFooterReadiness(tx,identity))).toBe(false);
    expect(queries).toEqual([]);expect(await state()).toEqual(before);
  });
  it("uses sender identity and generation CAS so a stale publisher cannot change the selected runtime",async()=>{
    const {publishDigestFooterReadiness}=await api();const before=await state();
    expect(await db.transaction(tx=>publishDigestFooterReadiness(tx,{...identity,generation:6}))).toBe(false);
    expect(await state()).toEqual(before);
  });
});
