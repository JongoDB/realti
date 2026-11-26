import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memberships, planEvents, plans, planStepOrigins, searches, steps } from "../../lib/db/schema";
import { planMutationResponseSchema } from "../../lib/api/v1/plan";
import { readStepCompletion } from "../../lib/plans/completion";
import { generatePlan } from "../../lib/plans/generation";
import { createStep, transitionStep, updateStep } from "../../lib/steps/commands";
import { createSearch } from "../../lib/searches/create-search";
import { closeDeal, createDeal, terminateDeal } from "../../lib/deals/commands";
import { nextNodeRequest } from "../helpers/next-node-request";
import { captureLogStreams } from "../helpers/log-streams";
import { apiFixture, apiRoles, readServerResponse, type ApiRole } from "./fixtures";

const { invalidate } = vi.hoisted(() => ({ invalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: invalidate }));

type Fixture = Awaited<ReturnType<typeof apiFixture>>;
type Context = { params: Promise<{ searchId: string; stepId: string }> };
type Handler = (request: Request, context: Context) => Promise<Response>;
const transitionModules = import.meta.glob<{ POST: Handler }>("../../app/api/v1/searches/[[]searchId]/plan/steps/[[]stepId]/transition/route.ts");
const removalModules = import.meta.glob<{ POST: Handler }>("../../app/api/v1/searches/[[]searchId]/plan/steps/[[]stepId]/removal/route.ts");

async function route(command: "transition" | "removal") {
  const load = Object.values(command === "transition" ? transitionModules : removalModules)[0];
  expect(load, `99d provides the public Step ${command} POST`).toBeTypeOf("function");
  return (await load()).POST;
}
function request(f: Fixture, role: ApiRole, stepId: string, command: "transition" | "removal", body: unknown) {
  return streamed(f, role, stepId, command, JSON.stringify(body));
}
function streamed(f: Fixture, role: ApiRole, stepId: string, command: "transition" | "removal", text: string, extraHeaders: Record<string, string> = {}) {
  return nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/plan/steps/${stepId}/${command}`, {
    method: "POST", headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }), ...extraHeaders },
  }), [new TextEncoder().encode(text)]);
}
const context = (f: Fixture, stepId: string): Context => ({ params: Promise.resolve({ searchId: f.searchId, stepId }) });
async function version(f: Fixture, stepId: string, role: "buyer" | "partner" = "buyer") {
  const result = await readStepCompletion(f.actors[role].userId, f.searchId, stepId);
  if (!result.ok) throw new Error(result.code);
  return result.view.version;
}
async function manual(f: Fixture, professional = false) {
  const result = await createStep(f.actors.buyer.userId, f.searchId, {
    title: "Private Step title", reason: "Private household reason", ownerRole: professional ? "lender" : "buyer", domain: professional ? "financing" : "general",
  });
  if (!result.ok) throw new Error(result.code);
  return result.stepId;
}
async function generated(f: Fixture) {
  const result = await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() });
  if (!result.ok) throw new Error(result.code);
  const [origin] = await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.semanticKey, "buyer_agreement"));
  expect(origin).toBeDefined();
  return origin.stepId;
}
async function success(response: Response, stepId: string) {
  expect(response.status).toBe(200);
  expect(await readServerResponse(response, planMutationResponseSchema, ["stepId"])).toEqual({ ok: true, data: { stepId } });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.has("access-control-allow-origin")).toBe(false);
}
async function failure(response: Response, status: number, code: string, field?: string) {
  expect(response.status).toBe(status);
  expect(await readServerResponse(response, planMutationResponseSchema, ["stepId"])).toEqual({ ok: false, code, ...(field ? { field } : {}) });
  expect(response.headers.get("cache-control")).toBe("no-store");
}
async function snapshot(f: Fixture) {
  return Promise.all([f.db.select().from(plans), f.db.select().from(steps), f.db.select().from(planStepOrigins), f.db.select().from(planEvents)]);
}
afterEach(() => { vi.restoreAllMocks(); invalidate.mockReset(); vi.unstubAllEnvs(); });

describe("docs/specs/native-apps.md 99d: Step transition and removal commands", () => {
  it("completes professional-owned work with a note and only returns the authorized Step ID", async () => {
    const f = await apiFixture();
    const stepId = await manual(f, true);
    const input = { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId), note: " Discussed with the lender " };
    const post = await route("transition");
    await success(await post(request(f, "partner", stepId, "transition", input), context(f, stepId)), stepId);
    const [step] = await f.db.select().from(steps).where(eq(steps.id, stepId));
    expect(step).toMatchObject({ status: "done", ownerRole: "lender", assignedUserId: null, completedByUserId: f.actors.partner.userId });
    expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/plan`, "layout"]]);
  });

  it("removes generated work through the public command and retains its tombstone", async () => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const input = { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
    const post = await route("removal");
    await success(await post(request(f, "buyer", stepId, "removal", input), context(f, stepId)), stepId);
    expect((await f.db.select().from(planStepOrigins).where(eq(planStepOrigins.stepId, stepId)))[0].dismissedAt).toBeInstanceOf(Date);
    expect(await f.db.select().from(steps).where(eq(steps.id, stepId))).toHaveLength(1);
    expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/plan`, "layout"]]);
  });

  it.each(apiRoles)("admits only the current household before either command consumes a body: %s", async role => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const denied = role === "anonymous" ? "unauthenticated" : role === "buyer" || role === "partner" ? null : "not_found";
    for (const command of ["transition", "removal"] as const) {
      const input = { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId), ...(command === "transition" ? { action: "complete" } : {}) };
      const before = await snapshot(f);
      const post = await route(command);
      const req = denied ? streamed(f, role, stepId, command, "{") : request(f, role, stepId, command, input);
      const body = vi.spyOn(req, "body", "get");
      const response = await post(req, context(f, stepId));
      if (denied) {
        await failure(response, denied === "unauthenticated" ? 401 : 404, denied);
        expect(body).not.toHaveBeenCalled();
        expect(req.bodyUsed).toBe(false);
        expect(await snapshot(f)).toEqual(before);
        expect(invalidate).not.toHaveBeenCalled();
      } else await success(response, stepId);
      body.mockRestore();
    }
    if (!denied) expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/plan`, "layout"], [`/s/${f.searchId}/plan`, "layout"]]);
  });

  it("keeps an assigned realtor's broader CORE authority outside the household Plan API", async () => {
    const f = await apiFixture();
    const stepId = await manual(f);
    expect(await updateStep(f.actors.buyer.userId, f.searchId, stepId, { ownerRole: "agent", assignedUserId: f.actors.realtor.userId })).toMatchObject({ ok: true });
    const post = await route("transition");
    const req = streamed(f, "realtor", stepId, "transition", "{");
    await failure(await post(req, context(f, stepId)), 404, "not_found");
    expect(req.bodyUsed).toBe(false);
    expect(invalidate).not.toHaveBeenCalled();
    expect(await transitionStep(f.actors.realtor.userId, f.searchId, stepId, "complete", { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
  });

  it("uses current version tokens for start, household reset, completion and reopen", async () => {
    const f = await apiFixture();
    const stepId = await manual(f);
    const post = await route("transition");
    for (const [action, status] of [["start", "in_progress"], ["reopen", "todo"], ["complete", "done"], ["reopen", "todo"]] as const) {
      const input = { action, mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
      await success(await post(request(f, "partner", stepId, "transition", input), context(f, stepId)), stepId);
      expect((await f.db.select().from(steps).where(eq(steps.id, stepId)))[0].status).toBe(status);
    }
    expect((await f.db.select().from(planEvents).where(eq(planEvents.stepId, stepId))).map(event => event.event)).toEqual(["step.started", "step.reset", "step.completed", "step.reopened"]);
    expect(invalidate.mock.calls).toEqual(Array.from({ length: 4 }, () => [`/s/${f.searchId}/plan`, "layout"]));
  });

  it("requires a professional completion note and trims before the Unicode character limit without a confirmation flag", async () => {
    const f = await apiFixture();
    const stepId = await manual(f, true);
    const post = await route("transition");
    const base = { action: "complete", expectedVersion: await version(f, stepId) };
    const before = await snapshot(f);
    for (const note of [undefined, "  ", "😀".repeat(1001)]) {
      await failure(await post(request(f, "partner", stepId, "transition", { ...base, mutationId: crypto.randomUUID(), ...(note === undefined ? {} : { note }) }), context(f, stepId)), 400, "validation");
      expect(await snapshot(f)).toEqual(before);
    }
    const note = "😀".repeat(1000);
    const input = { ...base, mutationId: crypto.randomUUID(), note: `  ${note}  ` };
    await success(await post(request(f, "partner", stepId, "transition", input), context(f, stepId)), stepId);
    const [event] = await f.db.select().from(planEvents).where(eq(planEvents.stepId, stepId));
    expect(event).toMatchObject({ actorUserId: f.actors.partner.userId, event: "step.completed", payload: { note } });
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("refuses stale versions and illegal transitions without writes or invalidation", async () => {
    const f = await apiFixture();
    const stepId = await manual(f);
    const post = await route("transition");
    const before = await snapshot(f);
    await failure(await post(request(f, "buyer", stepId, "transition", { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: "stale-version" }), context(f, stepId)), 409, "stale_step");
    await failure(await post(request(f, "buyer", stepId, "transition", { action: "reopen", mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) }), context(f, stepId)), 409, "illegal_transition");
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(["transition", "removal"] as const)("keeps %s JSON strict and reports only named schema fields", async command => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const post = await route(command);
    const base = { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId), ...(command === "transition" ? { action: "complete" } : {}) };
    const before = await snapshot(f);
    for (const extra of [{ actorUserId: f.actors.buyer.userId }, { role: "buyer" }, { ownerRole: "buyer" }, { confirmation: true }]) {
      await failure(await post(request(f, "buyer", stepId, command, { ...base, ...extra }), context(f, stepId)), 400, "validation");
    }
    for (const [patch, field] of [[{ mutationId: "invalid" }, "mutationId"], [{ expectedVersion: "" }, "expectedVersion"], [{ expectedVersion: "x".repeat(4097) }, "expectedVersion"]] as const) {
      await failure(await post(request(f, "buyer", stepId, command, { ...base, ...patch }), context(f, stepId)), 400, "validation", field);
    }
    if (command === "transition") {
      await failure(await post(request(f, "buyer", stepId, command, { ...base, action: "reset" }), context(f, stepId)), 400, "validation", "action");
      await failure(await post(request(f, "buyer", stepId, command, { ...base, note: null }), context(f, stepId)), 400, "validation", "note");
    }
    await failure(await post(streamed(f, "buyer", stepId, command, "{"), context(f, stepId)), 400, "validation");
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("counts streamed UTF-8 bytes at exactly 64 KiB independently of Content-Length", async () => {
    const f = await apiFixture();
    const stepId = await manual(f, true);
    const post = await route("transition");
    const base = { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId), note: "Reviewed 🧾" };
    const padding = 65536 - new TextEncoder().encode(JSON.stringify(base)).byteLength;
    const text = JSON.stringify({ ...base, note: " ".repeat(padding) + base.note });
    expect(new TextEncoder().encode(text)).toHaveLength(65536);
    const before = await snapshot(f);
    await failure(await post(streamed(f, "buyer", stepId, "transition", text + " ", { "content-length": "1" }), context(f, stepId)), 400, "validation");
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
    await success(await post(streamed(f, "buyer", stepId, "transition", text, { "content-length": "1" }), context(f, stepId)), stepId);
    expect((await f.db.select().from(planEvents).where(eq(planEvents.stepId, stepId)))[0].payload.note).toBe(base.note);
  });

  it.each(["transition", "removal"] as const)("refuses absent, malformed and cross-search %s targets before any body access", async command => {
    const f = await apiFixture();
    const stepId = await manual(f);
    const other = await createSearch(f.actors.buyer.userId, "Other search");
    if (!other.ok) throw new Error(other.code);
    const post = await route(command);
    const before = await snapshot(f);
    for (const params of [
      { searchId: f.searchId, stepId: "invalid" }, { searchId: "invalid", stepId },
      { searchId: f.searchId, stepId: crypto.randomUUID() }, { searchId: other.searchId, stepId },
    ]) {
      const req = streamed(f, "buyer", params.stepId, command, "{");
      const body = vi.spyOn(req, "body", "get");
      await failure(await post(req, { params: Promise.resolve(params) }), 404, "not_found");
      expect(body).not.toHaveBeenCalled(); expect(req.bodyUsed).toBe(false); body.mockRestore();
    }
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("replays completion before archive/stale checks but rejects another actor, command or new nonce", async () => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const post = await route("transition");
    const remove = await route("removal");
    const input = { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
    await success(await post(request(f, "partner", stepId, "transition", input), context(f, stepId)), stepId);
    await success(await remove(request(f, "buyer", stepId, "removal", { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) }), context(f, stepId)), stepId);
    const before = await snapshot(f);
    invalidate.mockClear();
    const logs = captureLogStreams();
    try {
      await success(await post(request(f, "partner", stepId, "transition", input), context(f, stepId)), stepId);
      await failure(await post(request(f, "buyer", stepId, "transition", input), context(f, stepId)), 400, "validation");
      await failure(await post(request(f, "partner", stepId, "transition", { ...input, action: "start" }), context(f, stepId)), 400, "validation");
      await failure(await post(request(f, "partner", stepId, "transition", { ...input, mutationId: crypto.randomUUID() }), context(f, stepId)), 409, "step_read_only");
      await failure(await remove(request(f, "partner", stepId, "removal", { mutationId: input.mutationId, expectedVersion: input.expectedVersion }), context(f, stepId)), 400, "validation");
      expect(await snapshot(f)).toEqual(before);
      expect(logs.lines()).toEqual([]);
      expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/plan`, "layout"]]);
    } finally { logs.restore(); }
  });

  it("replays removal without writes and keeps its tombstone across real Refresh", async () => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const post = await route("removal");
    const input = { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
    await success(await post(request(f, "partner", stepId, "removal", input), context(f, stepId)), stepId);
    const before = await snapshot(f);
    const logs = captureLogStreams();
    try {
      await success(await post(request(f, "partner", stepId, "removal", input), context(f, stepId)), stepId);
      await failure(await post(request(f, "buyer", stepId, "removal", input), context(f, stepId)), 400, "validation");
      await failure(await post(request(f, "partner", stepId, "removal", { ...input, mutationId: crypto.randomUUID() }), context(f, stepId)), 409, "step_read_only");
      expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() }, "refresh")).toMatchObject({ ok: true });
      expect(await snapshot(f)).toEqual(before);
      expect(logs.lines()).toEqual([]);
    } finally { logs.restore(); }
    expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/plan`, "layout"], [`/s/${f.searchId}/plan`, "layout"]]);
  });

  it("refuses removal of a manual Step without hard deletion", async () => {
    const f = await apiFixture();
    const stepId = await manual(f);
    const post = await route("removal");
    const before = await snapshot(f);
    await failure(await post(request(f, "buyer", stepId, "removal", { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) }), context(f, stepId)), 400, "validation");
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refuses a stale removal version without dismissing edited work", async () => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const input = { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
    expect(await updateStep(f.actors.buyer.userId, f.searchId, stepId, { title: "Household follow-up" })).toMatchObject({ ok: true });
    const before = await snapshot(f);
    const post = await route("removal");
    await failure(await post(request(f, "partner", stepId, "removal", input), context(f, stepId)), 409, "stale_step");
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(["closed", "terminated"] as const)("preserves the CORE transition policy for %s Deal work", async state => {
    const f = await apiFixture();
    const deal = await createDeal(f.actors.buyer.userId, f.searchId, { homeId: f.homeId, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const made = await createStep(f.actors.buyer.userId, f.searchId, { dealId: deal.dealId, title: "Deal follow-up", reason: "Review", ownerRole: "buyer", domain: "general" });
    if (!made.ok) throw new Error(made.code);
    expect(await (state === "closed" ? closeDeal : terminateDeal)(f.actors.buyer.userId, f.searchId, deal.dealId, "2026-11-02")).toMatchObject({ ok: true });
    const stepId = made.stepId;
    const before = await snapshot(f);
    const post = await route("transition");
    const response = await post(request(f, "partner", stepId, "transition", { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) }), context(f, stepId));
    if (state === "closed") {
      await success(response, stepId);
      expect((await f.db.select().from(steps).where(eq(steps.id, stepId)))[0]).toMatchObject({ status: "done", completedByUserId: f.actors.partner.userId });
      expect(invalidate.mock.calls).toEqual([[`/s/${f.searchId}/plan`, "layout"]]);
    } else {
      await failure(response, 409, "illegal_transition");
      expect(await snapshot(f)).toEqual(before);
      expect(invalidate).not.toHaveBeenCalled();
    }
  });

  it.each(["fenced", "removed", "demoted"] as const)("denies recorded receipts before body access once the actor is %s", async state => {
    const f = await apiFixture();
    const stepId = await generated(f);
    const transition = await route("transition"), removal = await route("removal");
    const complete = { action: "complete", mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
    await success(await transition(request(f, "partner", stepId, "transition", complete), context(f, stepId)), stepId);
    const remove = { mutationId: crypto.randomUUID(), expectedVersion: await version(f, stepId) };
    await success(await removal(request(f, "partner", stepId, "removal", remove), context(f, stepId)), stepId);
    if (state === "fenced") {
      vi.stubEnv("TRUST_DELETION_ENABLED", "false");
      await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.searchId));
    } else await f.db.update(memberships).set(state === "removed" ? { removedAt: new Date() } : { role: "family" }).where(eq(memberships.userId, f.actors.partner.userId));
    const before = await snapshot(f);
    invalidate.mockClear();
    for (const [command, input, post] of [["transition", complete, transition], ["removal", remove, removal]] as const) {
      const req = request(f, "partner", stepId, command, input), body = vi.spyOn(req, "body", "get");
      await failure(await post(req, context(f, stepId)), 404, "not_found");
      expect(body).not.toHaveBeenCalled(); expect(req.bodyUsed).toBe(false); body.mockRestore();
    }
    expect(await snapshot(f)).toEqual(before);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
