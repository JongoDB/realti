import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { apiFixture, type ApiRole } from "./fixtures";
import { planDatedFixture } from "./plan-dated-fixture";
import { nextNodeRequest } from "../helpers/next-node-request";
import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { createStep } from "../../lib/steps/commands";
import { generatePlan } from "../../lib/plans/generation";
import { readStepCompletion } from "../../lib/plans/completion";
import { planEvents, planStepOrigins, searches, steps } from "../../lib/db/schema";
import { minAppBuild, nativeApi } from "../../lib/version";
import {
  confirmPlanDateRequestSchema, planDateConfirmationResponseSchema, planMutationResponseSchema, planParamsSchema,
  planStepParamsSchema, planVersionQuerySchema, removePlanStepRequestSchema,
  transitionPlanStepRequestSchema,
} from "../../lib/api/v1/plan";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
type Params = { searchId: string; stepId?: string };
type Handler = (request: Request, context: { params: Promise<Params> }) => Promise<Response>;
type Endpoint = { name: string; method: string; path: string; handler: Handler };
async function endpoints(): Promise<Endpoint[]> {
  const root = "../../app/api/v1/searches/[searchId]/plan/";
  const definitions = [
    ["plan", "route", "GET"], ["step", "steps/[stepId]/route", "GET"],
    ["date", "steps/[stepId]/date-confirmation/route", "GET"],
    ["confirmDate", "steps/[stepId]/date-confirmation/route", "POST"],
    ["transition", "steps/[stepId]/transition/route", "POST"],
    ["remove", "steps/[stepId]/removal/route", "POST"],
  ] as const;
  return Promise.all(definitions.map(async ([name, path, method]) => {
    const route = await import(root + path);
    expect(route[method], `${name} actual export`).toBeTypeOf("function");
    return { name, method, path: path.replace(/\/?route$/, ""), handler: route[method] as Handler };
  }));
}
async function fixture(ownerRole = "lender") {
  const f = await apiFixture();
  expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
  const made = await createStep(f.actors.buyer.userId, f.searchId, { title: "CONTRACT_PRIVATE_TITLE", reason: "CONTRACT_PRIVATE_REASON", ownerRole, domain: "financing" });
  if (!made.ok) throw new Error(made.code);
  return { ...f, stepId: made.stepId };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function context(f: Fixture, endpoint: Endpoint, stepId = f.stepId) {
  return { params: Promise.resolve(endpoint.name === "plan" ? { searchId: f.searchId } : { searchId: f.searchId, stepId }) };
}
function request(f: Fixture, endpoint: Endpoint, role: ApiRole = "buyer", body?: string, query = "", extra: Record<string, string> = {}) {
  const path = endpoint.path.replace("[stepId]", f.stepId);
  const input = new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/plan/${path}${query}`, { method: endpoint.method,
    headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }), ...extra } });
  const bytes = body === undefined ? [] : [new TextEncoder().encode(body)];
  return nextNodeRequest(input, bytes);
}
async function version(f: Fixture, stepId = f.stepId) {
  const result = await readStepCompletion(f.actors.buyer.userId, f.searchId, stepId);
  if (!result.ok) throw new Error(result.code);
  return result.view.version;
}
function mutation(expectedVersion: string) { return { mutationId: crypto.randomUUID(), expectedVersion }; }
async function schemas() {
  return import("../../lib/api/v1/plan-view-schema");
}
function child(source: string) {
  const childEnv: NodeJS.ProcessEnv = { ...localNodeEnv() };
  Reflect.deleteProperty(childEnv, "NODE_ENV"); Reflect.deleteProperty(childEnv, "NODE_OPTIONS");
  return promisify(execFile)(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", source], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), env: childEnv, encoding: "utf8",
  });
}
function boundaryProbe(name: string, removeOwnGuard: boolean) {
  return `
    const Module = require("node:module");
    const { readFileSync } = require("node:fs");
    const { resolve, sep } = require("node:path");
    const { transformSync } = require("esbuild");
    const root = resolve(".") + sep;
    const target = resolve(${JSON.stringify(`lib/api/v1/${name}.ts`)});
    for (const extension of [".ts", ".tsx"]) {
      const original = Module._extensions[extension];
      Module._extensions[extension] = (loaded, filename) => {
        if (!filename.startsWith(root) || filename.includes(sep + "node_modules" + sep)
          || (!${removeOwnGuard} && filename === target)) return original(loaded, filename);
        const source = readFileSync(filename, "utf8").replace(/import\\s+["']server-only["'];?/g, "");
        loaded._compile(transformSync(source, { loader: extension === ".tsx" ? "tsx" : "ts", format: "cjs" }).code, filename);
      };
    }
    require(target);
    console.log("unguarded Plan module imported");
  `;
}

describe("docs/specs/native-apps.md · RLT-175 Plan API contract", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("reports the additive nativeApi 6 release without changing minAppBuild", () => {
    expect(nativeApi).toBe(6);
    expect(minAppBuild).toBe(0);
  });

  it("keeps paths and mutation inputs strict without inventing actor or confirmation fields", () => {
    expect(planParamsSchema.parse({ searchId: "malformed-domain-target" })).toEqual({ searchId: "malformed-domain-target" });
    expect(planStepParamsSchema.parse({ searchId: "search", stepId: "malformed-domain-target" }))
      .toEqual({ searchId: "search", stepId: "malformed-domain-target" });
    expect(planParamsSchema.safeParse({ searchId: "search", actor: "forged" }).success).toBe(false);
    expect(planStepParamsSchema.safeParse({ searchId: "search", stepId: "step", role: "buyer" }).success).toBe(false);
    const guards = { mutationId: crypto.randomUUID(), expectedVersion: "opaque-step-version" };
    const transition = { ...guards, action: "complete", note: ` ${"✨".repeat(1000)} ` };
    const date = { ...guards, expectedProposalHash: "a".repeat(64) };
    expect(transitionPlanStepRequestSchema.parse(transition)).toEqual(transition);
    expect(confirmPlanDateRequestSchema.parse(date)).toEqual(date);
    expect(removePlanStepRequestSchema.parse(guards)).toEqual(guards);
    for (const [schema, value] of [[transitionPlanStepRequestSchema, transition], [confirmPlanDateRequestSchema, date], [removePlanStepRequestSchema, guards]] as const) {
      for (const extra of [{ actorUserId: "forged" }, { role: "buyer" }, { ownerRole: "buyer" }, { confirmed: true }, { confirmProfessionalCompletion: true }]) {
        expect(schema.safeParse({ ...value, ...extra }).success).toBe(false);
      }
      expect(schema.safeParse({ ...value, mutationId: "not-a-uuid" }).success).toBe(false);
      for (const expectedVersion of ["", "x".repeat(4097), 1]) expect(schema.safeParse({ ...value, expectedVersion }).success).toBe(false);
      for (const expectedVersion of ["x", "x".repeat(4096)]) expect(schema.safeParse({ ...value, expectedVersion }).success).toBe(true);
    }
    expect(transitionPlanStepRequestSchema.safeParse({ ...transition, action: "reset" }).success).toBe(false);
    expect(transitionPlanStepRequestSchema.safeParse({ ...transition, note: 1 }).success).toBe(false);
    for (const expectedProposalHash of ["A".repeat(64), "a".repeat(63), "g".repeat(64), 1]) {
      expect(confirmPlanDateRequestSchema.safeParse({ ...date, expectedProposalHash }).success).toBe(false);
    }
  });

  it("bounds opaque query versions and keeps response receipts separate from raw command results", () => {
    for (const expectedVersion of ["x", "x".repeat(4096)]) expect(planVersionQuerySchema.parse({ expectedVersion })).toEqual({ expectedVersion });
    for (const expectedVersion of ["", "x".repeat(4097), 1, ["x", "x"]]) expect(planVersionQuerySchema.safeParse({ expectedVersion }).success).toBe(false);
    expect(planVersionQuerySchema.safeParse({ expectedVersion: "x", actor: "forged" }).success).toBe(false);
    expect(planMutationResponseSchema.parse({ ok: true, data: { stepId: "step", step: { facts: "PRIVATE" }, mutationId: "PRIVATE" } }))
      .toEqual({ ok: true, data: { stepId: "step" } });
    expect(planMutationResponseSchema.parse({ ok: false, code: "future_refusal", field: "future_field", rawProposal: "PRIVATE" }))
      .toEqual({ ok: false, code: "future_refusal", field: "future_field" });
    expect(planMutationResponseSchema.safeParse({ ok: true, data: { stepId: 1 } }).success).toBe(false);
  });

  it("imports the shared Plan controls and views without server aliases", async () => {
    const result = await child(`
      const controls = require("./lib/api/v1/plan.ts");
      const view = require("./lib/api/v1/plan-view-schema.ts");
      controls.planVersionQuerySchema.parse({ expectedVersion: "opaque" });
      view.planResponseSchema.parse({ ok: false, code: "future_refusal" });
      view.planStepResponseSchema.parse({ ok: false, code: "future_refusal" });
      console.log("pure Plan contracts imported");
    `);
    expect(result.stdout.trim()).toBe("pure Plan contracts imported");
  });

  it.each(["plan-admission", "plan-read", "plan-date-confirmation"])("enforces %s's own server boundary and detects its removal", async name => {
    // Strip dependency markers in child memory to prove the entry's own marker;
    // the mutation control also removes that marker. No repository file changes.
    await expect(child(boundaryProbe(name, false))).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("This module cannot be imported from a Client Component module"),
    });
    expect((await child(boundaryProbe(name, true))).stdout.trim()).toBe("unguarded Plan module imported");
  });

  it("guards all six handlers before authentication, target validation and body access", async () => {
    const f = await fixture();
    for (const endpoint of await endpoints()) {
      const forbiddenHeaders: (Record<string, string> | null)[] = [null, { "X-Realti-App": "" },
        { "X-Realti-App": "  " }, { origin: "http://localhost:3000" }, { origin: "null" }];
      for (const headers of forbiddenHeaders) {
        const input = request(f, endpoint, "buyer", endpoint.method === "POST" ? "{" : undefined, "?expectedVersion=", headers ?? {});
        if (headers === null) input.headers.delete("X-Realti-App");
        const body = vi.spyOn(input, "body", "get");
        const response = await endpoint.handler(input, context(f, endpoint, "bad-step"));
        expect(response.status, endpoint.name).toBe(403);
        expect(await response.json()).toEqual({ ok: false, code: "forbidden" });
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
      const input = request(f, endpoint, "anonymous", endpoint.method === "POST" ? "{" : undefined, "", {
        "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer",
      });
      const body = vi.spyOn(input, "body", "get"), response = await endpoint.handler(input, context(f, endpoint));
      expect(response.status, endpoint.name).toBe(401);
      expect(await response.json()).toEqual({ ok: false, code: "unauthenticated" });
      expect(body).not.toHaveBeenCalled(); body.mockRestore();
    }
  });

  it("admits household Step scope before bodies or date query validation and denies direct professional attempts", async () => {
    const f = await fixture();
    for (const endpoint of await endpoints()) {
      for (const role of ["family", "removed", "nonmember", "realtor"] as const) {
        if (role === "realtor" && endpoint.name === "plan") continue;
        const input = request(f, endpoint, role, endpoint.method === "POST" ? "{" : undefined, "?expectedVersion=");
        const body = vi.spyOn(input, "body", "get"), response = await endpoint.handler(input, context(f, endpoint));
        expect(response.status, `${endpoint.name}/${role}`).toBe(404);
        expect(await response.json()).toEqual({ ok: false, code: "not_found" });
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
      if (endpoint.name === "plan") continue;
      for (const stepId of ["not-a-uuid", crypto.randomUUID()]) {
        const input = request(f, endpoint, "buyer", endpoint.method === "POST" ? "{" : undefined, "?expectedVersion=");
        const body = vi.spyOn(input, "body", "get"), response = await endpoint.handler(input, context(f, endpoint, stepId));
        expect(response.status, `${endpoint.name}/${stepId}`).toBe(404);
        expect(await response.json()).toEqual({ ok: false, code: "not_found" });
        expect(body).not.toHaveBeenCalled(); body.mockRestore();
      }
    }
  });

  it("takes Plan identity and completion attribution from the Request cookie without a professional-confirmation field", async () => {
    const f = await fixture(), api = await endpoints(), expectedVersion = await version(f);
    const root = api.find(endpoint => endpoint.name === "plan")!, transition = api.find(endpoint => endpoint.name === "transition")!;
    const headers = { "X-Realti-User-Id": f.actors.buyer.userId, "X-Realti-Role": "buyer" };
    const raw = await (await root.handler(request(f, root, "partner", undefined, "", headers), context(f, root))).json();
    expect(raw.data.viewer).toMatchObject({ userId: f.actors.partner.userId, role: "partner" });
    const input = { ...mutation(expectedVersion), action: "complete" };
    const rejected = await transition.handler(request(f, transition, "partner", JSON.stringify(input), "", headers), context(f, transition));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ ok: false, code: "validation" });
    const accepted = await transition.handler(request(f, transition, "partner", JSON.stringify({ ...input, note: "  I checked with the lender.  " }), "", headers), context(f, transition));
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ ok: true, data: { stepId: f.stepId } });
    const [step] = await f.db.select().from(steps).where(eq(steps.id, f.stepId));
    expect(step).toMatchObject({ status: "done", ownerRole: "lender", completedByUserId: f.actors.partner.userId });
    const event = (await f.db.select().from(planEvents).where(eq(planEvents.stepId, f.stepId))).find(row => row.event === "step.completed");
    expect(event).toMatchObject({ actorUserId: f.actors.partner.userId, payload: { note: "I checked with the lender." } });
  });

  it("rejects forged mutation fields and bounds actual UTF-8 bytes rather than Content-Length", async () => {
    const f = await fixture(), api = await endpoints(), expectedVersion = await version(f);
    const transition = api.find(endpoint => endpoint.name === "transition")!;
    const payloads = {
      transition: { ...mutation(expectedVersion), action: "complete", note: "Public ✨ completion" },
      remove: mutation(expectedVersion),
      confirmDate: { ...mutation(expectedVersion), expectedProposalHash: "a".repeat(64) },
    };
    for (const endpoint of api.filter(endpoint => endpoint.method === "POST")) {
      const body = payloads[endpoint.name as keyof typeof payloads];
      const before = await f.db.select().from(planEvents);
      for (const extra of [{ actorUserId: f.actors.buyer.userId }, { role: "buyer" }, { confirmed: true }]) {
        const response = await endpoint.handler(request(f, endpoint, "buyer", JSON.stringify({ ...body, ...extra })), context(f, endpoint));
        expect(response.status, endpoint.name).toBe(400);
        expect(await response.json()).toMatchObject({ ok: false, code: "validation" });
      }
      const json = JSON.stringify(body), exact = json + " ".repeat(65536 - Buffer.byteLength(json));
      const blocked = await endpoint.handler(request(f, endpoint, "buyer", exact + " ", "", { "content-length": "1" }), context(f, endpoint));
      expect(blocked.status, endpoint.name).toBe(400);
      expect(await blocked.json()).toMatchObject({ ok: false, code: "validation" });
      expect(await f.db.select().from(planEvents)).toEqual(before);
    }
    const json = JSON.stringify(payloads.transition), exact = json + " ".repeat(65536 - Buffer.byteLength(json));
    const response = await transition.handler(request(f, transition, "buyer", exact, "", { "content-length": "999999" }), context(f, transition));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data: { stepId: f.stepId } });
  });

  it("requires exactly one bounded date version after Step admission and ignores unrelated query keys", async () => {
    const f = await fixture(), endpoint = (await endpoints()).find(endpoint => endpoint.name === "date")!;
    for (const query of ["", "?expectedVersion=", "?expectedVersion=x&expectedVersion=x", `?expectedVersion=${"x".repeat(4097)}`]) {
      const response = await endpoint.handler(request(f, endpoint, "buyer", undefined, query), context(f, endpoint));
      expect(response.status, query.slice(0, 60)).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "validation", field: "expectedVersion" });
    }
    const expectedVersion = await version(f);
    const query = `?expectedVersion=${encodeURIComponent(expectedVersion)}`;
    const plain = await endpoint.handler(request(f, endpoint, "buyer", undefined, query), context(f, endpoint));
    const unknown = await endpoint.handler(request(f, endpoint, "buyer", undefined, query + "&actor=forged&expectedProposalHash=forged"), context(f, endpoint));
    expect(plain.status).toBe(409);
    expect(await plain.json()).toEqual({ ok: false, code: "date_ineligible" });
    expect(unknown.status).toBe(409);
    expect(await unknown.json()).toEqual({ ok: false, code: "date_ineligible" });
    for (const expectedVersion of ["x", "x".repeat(4096)]) {
      const response = await endpoint.handler(request(f, endpoint, "buyer", undefined, `?expectedVersion=${expectedVersion}`), context(f, endpoint));
      expect(response.status).toBe(409);
      // Both boundary lengths pass query parsing and reach the real command's
      // manual-Step refusal; this Step has no rule-date proposal to compare.
      expect(await response.json()).toEqual({ ok: false, code: "date_ineligible" });
    }
  });

  it("returns eligible date consent only for the real displayed version and rejects mismatched versions", async () => {
    const f = await planDatedFixture(), endpoint = (await endpoints()).find(endpoint => endpoint.name === "date")!;
    const snapshot = async () => ({ steps: await f.db.select().from(steps),
      origins: await f.db.select().from(planStepOrigins), events: await f.db.select().from(planEvents) });
    const before = await snapshot();
    const query = `?expectedVersion=${encodeURIComponent(f.expectedVersion)}&future=ignored`;
    const response = await endpoint.handler(request(f, endpoint, "buyer", undefined, query), context(f, endpoint));
    expect(response.status).toBe(200);
    const raw = await response.json();
    expect(Object.keys(raw).sort()).toEqual(["data", "ok"]);
    expect(Object.keys(raw.data).sort()).toEqual(["stepId", "title", "eligible", "expectedVersion", "expectedProposalHash", "date", "source"].sort());
    expect(raw.data).toMatchObject({ stepId: f.stepId, eligible: true, expectedVersion: f.expectedVersion,
      expectedProposalHash: f.expectedProposalHash, date: { kind: "proposed", on: "2026-11-07" },
      source: { kind: "state_rule", pin: { ruleId: f.ruleId, ruleVersion: "1" } } });
    expect(raw.data.expectedProposalHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(raw)).not.toMatch(/"proposal"|"convention"|"inputs"|contextKey|recordedByUserId/);
    planDateConfirmationResponseSchema.parse(raw);
    for (const expectedVersion of ["x", "x".repeat(4096), `${f.expectedVersion}:stale`]) {
      const stale = await endpoint.handler(request(f, endpoint, "buyer", undefined,
        `?expectedVersion=${encodeURIComponent(expectedVersion)}`), context(f, endpoint));
      expect(stale.status).toBe(409);
      expect(await stale.json()).toEqual({ ok: false, code: "stale_step" });
    }
    expect(await snapshot()).toEqual(before);
  });

  it("ignores unknown Plan query keys but rejects repeated or malformed explicit home targets", async () => {
    const f = await fixture(), endpoint = (await endpoints()).find(endpoint => endpoint.name === "plan")!;
    const read = async (query: string) => endpoint.handler(request(f, endpoint, "buyer", undefined, query), context(f, endpoint));
    const baseline = await (await read("")).json();
    expect(await (await read("?actor=forged&role=family")).json()).toEqual(baseline);
    expect((await read("?homeId=")).status).toBe(200);
    for (const query of [`?homeId=${f.homeId}&homeId=${f.homeId}`, "?homeId=bad", `?homeId=${crypto.randomUUID()}`]) {
      const response = await read(query);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    }
  });

  it("keeps current deletion fences effective on every Plan handler while rollout flags are off", async () => {
    const f = await fixture(), expectedVersion = await version(f);
    vi.stubEnv("TRUST_DELETION_ENABLED", "false"); vi.stubEnv("TRUST_CLEANUP_ENABLED", "false");
    await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    const before = { steps: await f.db.select().from(steps), events: await f.db.select().from(planEvents) };
    for (const endpoint of await endpoints()) {
      const body = endpoint.method === "POST" ? JSON.stringify({ ...mutation(expectedVersion),
        ...(endpoint.name === "transition" ? { action: "complete", note: "Fence must refuse" } : {}),
        ...(endpoint.name === "confirmDate" ? { expectedProposalHash: "a".repeat(64) } : {}) }) : undefined;
      const response = await endpoint.handler(request(f, endpoint, "buyer", body), context(f, endpoint));
      expect(response.status, endpoint.name).toBe(404);
      expect(await response.json()).toEqual({ ok: false, code: "not_found" });
      expect(await f.db.select().from(steps)).toEqual(before.steps);
      expect(await f.db.select().from(planEvents)).toEqual(before.events);
    }
  });

  it("accepts future response values, strips extra data and unknown actions, and rejects malformed known fields", async () => {
    const f = await fixture(), api = await endpoints(), shared = await schemas();
    const root = api.find(endpoint => endpoint.name === "plan")!, step = api.find(endpoint => endpoint.name === "step")!;
    const raw = await (await root.handler(request(f, root), context(f, root))).json();
    const detail = await (await step.handler(request(f, step), context(f, step))).json();
    expect(shared.planResponseSchema.safeParse(raw).success).toBe(true);
    expect(shared.planStepResponseSchema.safeParse(detail).success).toBe(true);
    const future = structuredClone(raw);
    future.futureEnvelope = true; future.data.futureRoot = "ignored";
    future.data.viewer.role = "future-role"; future.data.phase = "future-phase";
    future.data.actions.push({ key: "future-action", href: "/future" });
    const row = future.data.groups.open.find((item: { id: string }) => item.id === f.stepId);
    row.status = "future-status"; row.ownerRole = "future-owner"; row.futureField = "ignored";
    row.actions.push({ key: "future-step-action" });
    const parsed = shared.planResponseSchema.parse(future);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(parsed.data.viewer.role).toBe("future-role");
    expect(parsed.data.phase).toBe("future-phase");
    expect(JSON.stringify(parsed)).not.toMatch(/futureEnvelope|futureRoot|futureField|future-action|future-step-action/);
    const normalized = JSON.parse(JSON.stringify(parsed));
    expect(normalized.data.groups.open.find((item: { id: string }) => item.id === f.stepId))
      .toMatchObject({ status: "future-status", ownerRole: "future-owner" });
    for (const corrupt of [
      (data: typeof raw.data) => { data.counts.open = -1; },
      (data: typeof raw.data) => { data.allSearches = "yes"; },
      (data: typeof raw.data) => { data.groups.open[0].actions[0].key = 7; },
    ]) {
      const broken = structuredClone(raw); corrupt(broken.data);
      expect(shared.planResponseSchema.safeParse(broken).success).toBe(false);
    }
    const brokenDetail = structuredClone(detail); brokenDetail.data.completion.version = 1;
    expect(shared.planStepResponseSchema.safeParse(brokenDetail).success).toBe(false);
  });
});
