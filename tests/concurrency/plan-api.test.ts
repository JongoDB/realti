// Guarded disposable PostgreSQL only. This file starts no service and uses no
// authentication, domain-command, evidence-loader or SQL mocks.
import { applySetCookies } from "better-auth/cookies";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuth, requestMagicLink, resetAuthForTests } from "../../lib/auth";
import { setTestDb } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { scheduleSearchDeletion } from "../../lib/data-rights/deletion";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { setMailerForTests } from "../../lib/email/mailer";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { leaveSearch } from "../../lib/members";
import { readStepCompletion } from "../../lib/plans/completion";
import { readStepDateProposal } from "../../lib/plans/dates";
import { generatePlan } from "../../lib/plans/generation";
import { saveIntake, usePlanHome as activatePlanHome } from "../../lib/plans/intake";
import { readPlanChanges, removePlanStep } from "../../lib/plans/review";
import { importStatePack } from "../../lib/state-rules/packs";
import { ruleContentHash, statePackSchema } from "../../lib/state-rules/model";
import { evidenceForRule } from "../../lib/state-rules/review-evidence";
import { commandFixture } from "../deals/command-fixtures";
import txFixture from "../fixtures/state-packs/TX/1.json";
import { basePack, period, rule } from "../fixtures/state-packs/builders";
import { nextNodeRequest } from "../helpers/next-node-request";
import { createHardeningPool } from "./postgres";

// Next's cache API needs a render context. Only that external cache effect is
// replaced; requests, cookies, authorization, locks and commands remain real.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Context = { params: Promise<{ searchId: string; stepId: string }> };
type Handler = (request: Request, context: Context) => Promise<Response>;
let pool: Pool, observer: PoolClient, blocker: PoolClient;
let blockerPid: number;
let mailer: MemoryMailer;
const applicationName = "rlt175-plan-api-races";
const mutation = () => ({ mutationId: crypto.randomUUID() });

async function authenticatedCookie(email: string) {
  const before = mailer.sent.length;
  expect(await requestMagicLink({ email, origin: "http://localhost:3000", callbackUrl: "/" })).toMatchObject({ ok: true });
  const link = mailer.sent[before]?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error("fixture_magic_link_missing");
  const token = new URL(link).searchParams.get("token");
  if (!token) throw new Error("fixture_magic_token_missing");
  const verified = await getAuth().api.magicLinkVerify({
    query: { token }, headers: new Headers({ origin: "http://localhost:3000" }), returnHeaders: true,
  });
  const headers = new Headers();
  applySetCookies(headers, verified.headers.getSetCookie());
  const cookie = headers.get("cookie");
  if (!cookie) throw new Error("fixture_cookie_missing");
  const session = await getAuth().api.getSession({ headers: new Headers({ cookie }) });
  expect(session?.user.email).toBe(email);
  return cookie;
}

async function fixture() {
  const f = await commandFixture();
  const buyerCookie = await authenticatedCookie("buyer@example.com");
  const partnerCookie = await authenticatedCookie("partner@example.com");
  expect(await generatePlan(f.people.buyer, f.search.id, mutation())).toMatchObject({ ok: true });
  const [plan] = await f.db.select().from(schema.plans).where(eq(schema.plans.searchId, f.search.id));
  const [origin] = await f.db.select().from(schema.planStepOrigins).where(eq(schema.planStepOrigins.planId, plan.id));
  if (!origin) throw new Error("fixture_generated_step_missing");
  return { ...f, plan, stepId: origin.stepId, buyerCookie, partnerCookie };
}

async function post(f: Fixture, suffix: "transition" | "date-confirmation", input: unknown, cookie = f.partnerCookie) {
  const path = `../../app/api/v1/searches/[searchId]/plan/steps/[stepId]/${suffix}/route`;
  const route = await import(path) as { POST?: Handler };
  expect(route.POST, `approved 99d ${suffix} HTTP route`).toBeTypeOf("function");
  const request = nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.search.id}/plan/steps/${f.stepId}/${suffix}`, {
    method: "POST", headers: { "X-Realti-App": "0.2.0/1", cookie, "content-type": "application/json" },
  }), [new TextEncoder().encode(JSON.stringify(input))]);
  return route.POST!(request, { params: Promise.resolve({ searchId: f.search.id, stepId: f.stepId }) });
}

async function version(f: Fixture) {
  const read = await readStepCompletion(f.people.partner, f.search.id, f.stepId);
  if (!read.ok) throw new Error(read.code);
  return read.view.version;
}
async function step(f: Fixture) {
  return (await observer.query("select row_to_json(s) as value from steps s where id=$1", [f.stepId])).rows[0].value;
}
async function receipts(f: Fixture, event: "step.completed" | "step.date_confirmed") {
  return (await observer.query("select actor_user_id,mutation_id,created_at from plan_events where step_id=$1 and event=$2", [f.stepId, event])).rows;
}

// The trigger does not replace SQL. It pauses a real writer with its normal
// locks held. Membership's AFTER trigger sorts after the existing revocation
// trigger, which acquires the Plan lock before this fixture barrier.
async function orderedRace<A, B>(target: { table: "plan_step_origins" | "memberships" | "searches" | "plans" | "steps"; column: "step_id" | "user_id" | "id"; value: string }, firstCommand: () => Promise<A>, secondCommand: () => Promise<B>) {
  const timing = target.table === "memberships" ? "after" : "before";
  await observer.query(`create trigger rlt175_pause ${timing} update on ${target.table} for each row execute function rlt175_pause_write('${target.column}','${target.value}')`);
  await blocker.query("begin");
  await blocker.query("select pg_advisory_xact_lock(175,39)");
  const first = firstCommand();
  let second: Promise<B> | undefined;
  try {
    const firstPid = await Promise.race([waitForBlocked(blockerPid), first.then(() => { throw new Error("writer_finished_without_barrier"); })]);
    second = secondCommand();
    const secondPid = await Promise.race([waitForBlocked(firstPid), second.then(() => { throw new Error("http_race_finished_without_lock_wait"); })]);
    expect(secondPid).not.toBe(firstPid);
  } finally {
    await blocker.query("commit");
    await Promise.allSettled([first, ...(second ? [second] : [])]);
    await observer.query(`drop trigger rlt175_pause on ${target.table}`);
  }
  return [await first, await second!] as const;
}
async function waitForBlocked(pid: number) {
  let waitingPid = 0;
  await vi.waitFor(async () => {
    const result = await observer.query<{ pid: number }>(`select pid from pg_stat_activity
      where application_name=$1 and wait_event_type='Lock' and $2=any(pg_blocking_pids(pid))`, [applicationName, pid]);
    expect(result.rows).toHaveLength(1);
    waitingPid = result.rows[0].pid;
  }, { timeout: 5000, interval: 10 });
  return waitingPid;
}

async function anchor(f: Fixture, on: string) {
  return saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "events.contractEffective": { on, at: null, zone: null } } });
}
async function datedFixture() {
  const f = await fixture();
  vi.stubEnv("RULES_PRIVATE_USE_ENABLED", "true");
  vi.stubEnv("RULES_PRIVATE_USE_SEARCH_ID", f.search.id);
  vi.stubEnv("RULES_ADMIN_EMAIL", "buyer@example.com");
  const release = Number((await observer.query("select coalesce(max(release),0)+1 as n from state_pack_releases where state='PA'")).rows[0].n);
  // Reuse the permitted public source/date citation already used by the RULES
  // fixture. This local Plan period is test data, never production guidance.
  const publicRule = txFixture.rules.find(row => row.ruleId === "TX.buyer_agreement.review") ?? txFixture.rules.find(row => row.effectiveFrom === "2026-01-01");
  if (!publicRule) throw new Error("fixture_public_rule_missing");
  const ruleId = `PA.api.${crypto.randomUUID()}`;
  const sourceIds = new Set(publicRule.citations.map(citation => citation.sourceId));
  const pack = statePackSchema.parse({ ...basePack(), fixtureOnly: false, release,
    sources: txFixture.sources.filter(source => sourceIds.has(source.sourceId)),
    facts: [{ key: "events.contractEffective", type: "event", label: "Planning anchor", countsFromKey: "contract_effective", askRole: "agent" }],
    countyTimeZones: [{ countyFips: "42101", zones: ["America/New_York"], citations: publicRule.citations }],
    rules: [rule(ruleId, period(), { citations: publicRule.citations, effectiveFrom: publicRule.effectiveFrom, phase: "pre_offer", topic: "periods" })],
  });
  await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/realti_ci_hardening", importedBy: f.people.buyer, connect: async () => observer });
  for (const source of pack.sources) {
    const snapshot = source.snapshots[0];
    await observer.query("update rule_sources set health='healthy',last_success_at=clock_timestamp(),next_due_at=clock_timestamp()+interval '30 days' where source_id=$1", [source.sourceId]);
    await observer.query("insert into rule_source_observations(source_id,snapshot_hash,attempted_at,retrieved_at,status,robots_decision) values($1,$2,clock_timestamp(),clock_timestamp(),'success','allowed')", [source.sourceId, snapshot.hash]);
  }
  const evidence = await evidenceForRule(observer, pack.rules[0], pack);
  if (!evidence.ok) throw new Error(evidence.code);
  await observer.query("insert into rule_checks(rule_id,version,stage,content_hash,evidence_hash,result,findings) values($1,1,'check',$2,$3,'pass','[]')", [ruleId, ruleContentHash(pack.rules[0]), evidence.evidenceHash]);
  const [home] = await f.db.update(schema.homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia",
    jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() },
  }).where(eq(schema.homes.id, f.home.id)).returning();
  expect(await activatePlanHome(f.people.buyer, f.search.id, { ...mutation(), homeId: home.id, addressKey: addressKey(home) })).toMatchObject({ ok: true });
  expect(await anchor(f, "2026-11-02")).toMatchObject({ ok: true });
  const [generated] = await f.db.select().from(schema.steps).where(eq(schema.steps.sourceRuleKey, ruleId));
  if (!generated) throw new Error("fixture_dated_step_missing");
  const dated = { ...f, home, stepId: generated.id };
  const proposal = await readStepDateProposal(f.people.partner, f.search.id, generated.id);
  expect(proposal).toMatchObject({ ok: true, eligible: true, proposal: { on: "2026-11-07" } });
  if (!proposal.ok || !proposal.expectedProposalHash) throw new Error("fixture_date_consent_missing");
  return { f: dated, input: { ...mutation(), expectedVersion: proposal.expectedVersion, expectedProposalHash: proposal.expectedProposalHash } };
}

describe("docs/specs/native-apps.md — 99d Plan HTTP lock races on PostgreSQL 17", () => {
  beforeAll(async () => {
    pool = createHardeningPool(); pool.options.application_name = applicationName;
    observer = await pool.connect(); blocker = await pool.connect();
    blockerPid = (await blocker.query("select pg_backend_pid() as pid")).rows[0].pid;
    await migrate(drizzle(observer, { schema }), { migrationsFolder: "./drizzle" });
    setTestDb(drizzle(pool, { schema }));
    await observer.query(`create function rlt175_pause_write() returns trigger language plpgsql as $$ begin
      if to_jsonb(new)->>tg_argv[0]=tg_argv[1] then perform pg_advisory_xact_lock(175,39); end if; return new; end $$`);
  });
  beforeEach(async () => {
    resetAuthForTests();
    mailer = new MemoryMailer(); setMailerForTests(mailer);
    await observer.query("truncate data_rights_cleanup_objects,data_deletion_requests,data_rights_runtime,mail_attempts,mail_suppressions,mail_webhook_receipts,email_dispatches,notification_runtime,auth_rate_limits,request_limit_events,searches cascade");
    await observer.query('delete from "user"');
  });
  afterEach(async () => { await blocker.query("rollback"); vi.unstubAllEnvs(); });
  afterAll(async () => {
    await observer?.query("drop function if exists rlt175_pause_write() cascade");
    resetAuthForTests(); setTestDb(null); setMailerForTests(null);
    blocker?.release(); observer?.release(); await pool?.end();
  });

  it("completion HTTP uses its Request cookie, commits one real actor receipt and replays unchanged", async () => {
    const f = await fixture(), input = { action: "complete", ...mutation(), expectedVersion: await version(f), note: "Reviewed the public guidance" };
    const response = await post(f, "transition", input);
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true, data: { stepId: f.stepId } });
    const saved = await step(f), events = await receipts(f, "step.completed");
    expect(saved.completed_by_user_id).toBe(f.people.partner); expect(events).toHaveLength(1);
    expect(events[0].actor_user_id).toBe(f.people.partner); expect(new Date(saved.completed_at).getTime()).toBe(events[0].created_at.getTime());
    const replay = await post(f, "transition", input);
    expect(await replay.json()).toEqual({ ok: true, data: { stepId: f.stepId } });
    expect(await step(f)).toEqual(saved); expect(await receipts(f, "step.completed")).toEqual(events);
  });

  it("archive wins the Plan lock and the waiting HTTP completion cannot mutate earlier work", async () => {
    const f = await fixture(), expectedVersion = await version(f), before = await step(f);
    const [archived, response] = await orderedRace({ table: "plan_step_origins", column: "step_id", value: f.stepId },
      () => removePlanStep(f.people.buyer, f.search.id, f.stepId, { ...mutation(), expectedVersion }),
      () => post(f, "transition", { action: "complete", ...mutation(), expectedVersion }));
    expect(archived).toMatchObject({ ok: true }); expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "step_read_only" });
    expect(await step(f)).toEqual(before); expect(await receipts(f, "step.completed")).toEqual([]);
  });

  it("Leave wins and the waiting HTTP completion cannot write with the revoked Request cookie", async () => {
    const f = await fixture(), expectedVersion = await version(f), before = await step(f);
    const [left, response] = await orderedRace({ table: "memberships", column: "user_id", value: f.people.partner },
      () => leaveSearch(f.people.partner, f.search.id),
      () => post(f, "transition", { action: "complete", ...mutation(), expectedVersion }));
    expect(left).toMatchObject({ ok: true }); expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    expect(await step(f)).toEqual(before); expect(await receipts(f, "step.completed")).toEqual([]);
  });

  it("scheduling a deletion wins and the waiting HTTP completion cannot cross the search fence", async () => {
    const f = await fixture(), expectedVersion = await version(f), before = await step(f);
    vi.stubEnv("TRUST_DELETION_ENABLED", "true");
    const [scheduled, response] = await orderedRace({ table: "searches", column: "id", value: f.search.id },
      () => scheduleSearchDeletion({ userId: f.people.buyer, sessionCreatedAt: new Date() }, f.search.id, f.search.name, crypto.randomUUID()),
      () => post(f, "transition", { action: "complete", ...mutation(), expectedVersion }));
    expect(scheduled).toMatchObject({ ok: true }); expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    expect(await step(f)).toEqual(before); expect(await receipts(f, "step.completed")).toEqual([]);
  });

  it("changed intake wins the Plan lock and the waiting HTTP date confirmation refuses stale consent", async () => {
    const { f, input } = await datedFixture(), before = await step(f);
    const [saved, response] = await orderedRace({ table: "plans", column: "id", value: f.plan.id },
      () => anchor(f, "2026-11-03"), () => post(f, "date-confirmation", input));
    expect(saved).toMatchObject({ ok: true }); expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "stale_proposal" });
    expect(await step(f)).toEqual(before); expect(await receipts(f, "step.date_confirmed")).toEqual([]);
  });

  it("HTTP date confirmation wins, then waiting intake preserves its accepted date and opens explicit review", async () => {
    const { f, input } = await datedFixture();
    const [response, saved] = await orderedRace({ table: "steps", column: "id", value: f.stepId },
      () => post(f, "date-confirmation", input), () => anchor(f, "2026-11-03"));
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true, data: { stepId: f.stepId } });
    expect(saved).toMatchObject({ ok: true });
    expect(await step(f)).toMatchObject({ due_on: "2026-11-07", counts_from_on: "2026-11-02", counts_from_key: "contract_effective", period_days: 5, day_basis: "calendar", status: "todo", completed_at: null });
    expect(await receipts(f, "step.date_confirmed")).toHaveLength(1);
    const review = await readPlanChanges(f.people.buyer, f.search.id);
    expect(review.ok).toBe(true); if (!review.ok) throw new Error(review.code);
    expect(review.changes.find(change => change.stepId === f.stepId)?.choices).toEqual(["confirm_date", "keep_date"]);
  });
});
