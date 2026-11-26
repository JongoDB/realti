import { describe, expect, it, vi } from "vitest";
import { seed } from "../deals/fixtures";
import { historicalDatabase } from "../state-rules/storage-fixtures";

const api = () => import("../../scripts/apply-notification-digest-schema");

describe("docs/specs/notifications.md — RLT-56 additive digest schema", () => {
  it("installs only three tables and four nullable fields, keeps old writers valid, and replays harmlessly", async () => {
    const { migration, applyNotificationDigestSchema, tables } = await api();
    const db = await historicalDatabase(migration);
    try {
      const before = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;
      await db.exec("INSERT INTO notification_runtime(id,generation,last_success_at) VALUES(1,7,'2026-11-20T12:00Z')");
      expect(await applyNotificationDigestSchema(db)).toMatchObject({ applied: true });
      expect(await applyNotificationDigestSchema(db)).toMatchObject({ applied: false });
      expect(tables).toHaveLength(3);
      expect((await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows).toHaveLength(before.length + 3);
      expect((await db.query("SELECT generation,last_success_at FROM notification_runtime")).rows[0]).toEqual({generation:7,last_success_at:new Date("2026-11-20T12:00Z")});
      expect((await db.query("SELECT capture_protocol,capture_generation,digest_footer_ready FROM notification_runtime")).rows).toEqual([{capture_protocol:null,capture_generation:null,digest_footer_ready:null}]);
      await expect(db.exec("UPDATE notification_runtime SET capture_protocol=1")).rejects.toThrow();
      await db.exec("UPDATE notification_runtime SET capture_protocol=1,capture_generation=1,capture_started_at=clock_timestamp()");
    } finally { await db.close(); }
  });

  it("rejects partial installation and predecessor drift without repairing either", async () => {
    const { migration, applyNotificationDigestSchema } = await api();
    for (const mutation of ["CREATE TABLE search_changes(id uuid)", "ALTER TABLE notification_runtime ADD COLUMN surprise text"]) {
      const db = await historicalDatabase(migration);
      try {
        await db.exec(mutation);
        await expect(applyNotificationDigestSchema(db)).rejects.toThrow(/definitions|Partial|prerequisite/);
        expect((await db.query("SELECT to_regclass('notification_digest_items') AS name")).rows[0]).toEqual({name:null});
      } finally { await db.close(); }
    }
  });

  it.each([
    "ALTER TABLE search_changes ENABLE ROW LEVEL SECURITY",
    "DROP INDEX search_changes_time_idx",
    "ALTER TABLE notification_runtime DROP CONSTRAINT notification_runtime_capture_state",
    "ALTER TABLE notification_digest_items ALTER COLUMN outcome SET DEFAULT 'accepted'",
    "ALTER TABLE notification_warning_observations DROP CONSTRAINT notification_warning_observations_valid",
  ])("rejects complete definition drift: %s", async mutation => {
    const { applyNotificationDigestSchema } = await api();
    const db = await historicalDatabase();
    try { await db.exec(mutation); await expect(applyNotificationDigestSchema(db)).rejects.toThrow(/definitions/); }
    finally { await db.close(); }
  });

  it("rolls back every additive statement on a failed application", async () => {
    const { migration, applyNotificationDigestSchema } = await api();
    const db = await historicalDatabase(migration);
    try {
      await expect(applyNotificationDigestSchema({query: async <T>(sql:string, params?:unknown[]) => {
        if (/CREATE INDEX/.test(sql)) throw new Error("injected failure");
        return {rows:(await db.query(sql,params)).rows as T[]};
      }})).rejects.toThrow("injected failure");
      expect((await db.query("SELECT to_regclass('search_changes') AS name")).rows[0]).toEqual({name:null});
      expect((await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='notification_runtime' AND column_name='capture_protocol'")).rows).toEqual([]);
    } finally { await db.close(); }
  });

  it("previews offline with sanitized target information and requires explicit apply", async () => {
    const { applySchemaCli } = await api();
    const log = vi.spyOn(console,"log").mockImplementation(() => {});
    try {
      await applySchemaCli([], {DATABASE_URL:"postgresql://userCanary:passwordCanary@127.0.0.1:1/fixture?application_name=privateCanary"});
      const output=log.mock.calls.flat().join("\n");
      expect(output).toContain("DRY RUN"); expect(output).toContain('Target host: "127.0.0.1"; database: "fixture"');
      for (const canary of ["userCanary","passwordCanary","privateCanary"]) expect(output).not.toContain(canary);
      await expect(applySchemaCli(["--apply"],{})).rejects.toThrow(/explicit DATABASE_URL/);
      await expect(applySchemaCli(["--unexpected"],{})).rejects.toThrow(/Usage/);
    } finally { log.mockRestore(); }
  });
});


describe("docs/specs/notifications.md — RLT-56 schema data boundaries",()=>{
  it("rejects missing or mixed resource identities and permits exactly the seven approved shapes",async()=>{
    const db=await historicalDatabase();
    try {
      const ids=await seed(db);
      const [comment]=(await db.query<{id:string}>("INSERT INTO comments(home_id,author_user_id,author_role,body) VALUES($1,$2,'buyer','fixture') RETURNING id",[ids.home,ids.buyer])).rows;
      for (const kind of ["home.added","home.updated","vote.changed","comment.added","step.created","warning.added","warning.removed"]) {
        await expect(db.query("INSERT INTO search_changes(search_id,kind,origin_id,capture_generation) VALUES($1,$2,gen_random_uuid(),1)",[ids.search,kind])).rejects.toThrow(/search_changes_resource/);
        const home=kind.startsWith("home.")||kind==="vote.changed"||kind==="comment.added"?ids.home:null;
        const step=kind.startsWith("step.")||kind.startsWith("warning.")?ids.open:null;
        const warning=kind.startsWith("warning.")?"retired":null;
        const params=[ids.search,kind,home,step,kind==="comment.added"?comment.id:null,kind==="vote.changed"?crypto.randomUUID():null,warning];
        await db.query("INSERT INTO search_changes(search_id,kind,origin_id,capture_generation,home_id,step_id,comment_id,vote_subject_key,warning_kind) VALUES($1,$2,gen_random_uuid(),1,$3,$4,$5,$6,$7)",params);
      }
      expect((await db.query("SELECT id FROM search_changes")).rows).toHaveLength(7);
      await expect(db.query("INSERT INTO search_changes(search_id,kind,origin_id,capture_generation,home_id,step_id) VALUES($1,'home.added',gen_random_uuid(),1,$2,$3)",[ids.search,ids.home,ids.open])).rejects.toThrow(/resource/);
      await expect(db.query("UPDATE search_changes SET capture_generation=0")).rejects.toThrow(/generation/);
      await expect(db.query("UPDATE search_changes SET warning_kind='invented' WHERE kind='warning.added'")).rejects.toThrow(/warning/);
      await db.query("INSERT INTO notification_warning_observations(step_id,warning_kind,present,evidence_revision,capture_generation,first_observed_at,observed_at) VALUES($1,'retired',false,repeat('a',64),1,now(),now())",[ids.open]);
      for(const mutation of ["revision=-1","capture_generation=0","evidence_revision=repeat('A',64)","warning_kind='invented'"]) await expect(db.query(`UPDATE notification_warning_observations SET ${mutation}`)).rejects.toThrow(/valid/);
      await db.query("DELETE FROM steps WHERE id=$1",[ids.open]);
      expect((await db.query("SELECT step_id FROM notification_warning_observations")).rows).toHaveLength(0);
      expect((await db.query("SELECT id FROM search_changes WHERE step_id IS NOT NULL")).rows).toHaveLength(0);
    } finally {await db.close();}
  });
  it("checks baseline structure and hard array limits without treating JSON NULL or absent keys as valid",async()=>{
    const db=await historicalDatabase();
    try {
      const ids=await seed(db);
      await db.query("INSERT INTO notification_preferences(search_id,user_id) VALUES($1,$2)",[ids.search,ids.buyer]);
      const baseline={version:1,captureGeneration:1,observedAt:"2026-11-26T12:00:00.123456Z",membership:null,participants:[],assignments:[]};
      const save=(value:unknown)=>db.query("UPDATE notification_preferences SET digest_access_baseline=$1::jsonb",[JSON.stringify(value)]);
      for(const value of [null,{},[],{...baseline,version:2},{...baseline,captureGeneration:0},{...baseline,membership:[]},{...baseline,participants:[null]},{...baseline,assignments:["private"]},{...baseline,participants:Array(501).fill({})},{...baseline,assignments:Array(2001).fill({})}]) await expect(save(value)).rejects.toThrow(/digest_baseline/);
      const missing={...baseline} as Partial<typeof baseline>; delete missing.membership;
      await expect(save(missing)).rejects.toThrow(/digest_baseline/);
      await save({...baseline,participants:Array(500).fill({}),assignments:Array(2000).fill({})});
      await db.query("UPDATE notification_preferences SET digest_access_baseline=NULL");
    } finally {await db.close();}
  });
  it("recognizes the complete approved extension on the legacy apply path and rejects extra drift",async()=>{
    const {applyNotificationSchema}=await import("../../scripts/apply-notification-schema");
    const db=await historicalDatabase();
    try {
      expect(await applyNotificationSchema(db,true)).toMatchObject({applied:false});
      await db.query("ALTER TABLE notification_runtime ADD COLUMN surprise boolean");
      await expect(applyNotificationSchema(db,true)).rejects.toThrow(/definitions/);
    } finally {await db.close();}
  });
});
