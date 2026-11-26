import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { memberships, planEvents, planStepOrigins, searches, statePackReleases, steps } from "../../lib/db/schema";
import { addressKey } from "../../lib/jurisdictions/model";
import * as dates from "../../lib/plans/dates";
import * as screen from "../../lib/plans/screen";
import { saveIntake } from "../../lib/plans/intake";
import { hash } from "../../lib/plans/proposals";
import { resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { testRequestHeaders } from "../helpers/request-headers";
import { nextNodeRequest } from "../helpers/next-node-request";
import { changesFixture, mutation } from "../plans/changes-fixtures";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
type Role = "buyer" | "partner" | "family" | "realtor" | "removed" | "nonmember" | "anonymous";
type Handler = (request: Request, context: { params: Promise<{ searchId: string; stepId: string }> }) => Promise<Response>;
async function api() {
  const path = "../../app/api/v1/searches/[searchId]/plan/steps/[stepId]/date-confirmation/route";
  const route = await import(path).catch(() => ({})) as Record<string, unknown>;
  expect(route.GET, "99d provides fresh date-consent GET").toBeTypeOf("function");
  expect(route.POST, "99d provides date-confirmation POST").toBeTypeOf("function");
  const schemaPath = "../../lib/api/v1/plan";
  const schemas = await import(schemaPath) as Record<string, z.ZodType>;
  return { GET: route.GET as Handler, POST: route.POST as Handler, schemas };
}
async function fixture() {
  const { mailer } = await resetApp();
  const f = await changesFixture();
  const cookies = {} as Record<Exclude<Role, "anonymous">, string>;
  const emails = { buyer: "buyer", partner: "partner", family: "family", realtor: "agent", removed: "title", nonmember: "other" };
  for (const role of Object.keys(emails) as Exclude<Role, "anonymous">[]) {
    await signIn(`${emails[role]}@example.com`, mailer);
    cookies[role] = testRequestHeaders.current.get("cookie")!;
  }
  await f.db.insert(memberships).values({ searchId: f.search.id, userId: f.people.title, role: "family", removedAt: new Date() });
  const pack = f.pack();
  await f.db.insert(statePackReleases).values({ state: pack.state, release: pack.release, schemaVersion: 1, fixtureOnly: false, pack, contentHash: hash(pack) }).onConflictDoNothing();
  async function anchor(on = "2026-11-02") {
    expect(await saveIntake(f.people.buyer, f.search.id, { ...mutation(), homeId: f.home.id, addressKey: addressKey(f.home),
      answers: { "events.contractEffective": { on, at: null, zone: null } } })).toMatchObject({ ok: true });
  }
  await anchor();
  const detail = await screen.readPlanStepDetail(f.people.buyer, f.search.id, f.step.id);
  if (!detail.ok) throw new Error(detail.code);
  const expectedVersion = detail.completion.version;
  function request(role: Role = "buyer", method = "GET", query = `?expectedVersion=${encodeURIComponent(expectedVersion)}`, body?: unknown, stepId = f.step.id) {
    const input = new Request(`http://localhost:3000/api/v1/searches/${f.search.id}/plan/steps/${stepId}/date-confirmation${query}`, {
      method, headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: cookies[role] }) },
    });
    return nextNodeRequest(input, body === undefined ? [] : [new TextEncoder().encode(JSON.stringify(body))]);
  }
  const context = (stepId = f.step.id) => ({ params: Promise.resolve({ searchId: f.search.id, stepId }) });
  return { ...f, cookies, detail, anchor, request, context };
}
async function consent(f: Awaited<ReturnType<typeof fixture>>, GET: Handler) {
  const response = await GET(f.request(), f.context());
  expect(response.status).toBe(200);
  return (await response.json()).data as { expectedVersion: string; expectedProposalHash: string; stepId: string };
}

describe("docs/specs/native-apps.md — 99d fresh date consent and confirmation", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.mocked(revalidatePath).mockClear(); });

  it("returns only the household's rendered consent bound to its displayed Step version without writes", async () => {
    const f = await fixture(), { GET, schemas } = await api();
    const before = await Promise.all([f.db.select().from(steps), f.db.select().from(planEvents), f.db.select().from(planStepOrigins)]);
    for (const role of ["buyer", "partner", "family", "realtor", "removed", "nonmember", "anonymous"] as const) {
      const response = await GET(f.request(role), f.context());
      const raw = await response.json();
      schemas.planDateConfirmationResponseSchema.parse(raw);
      const allowed = role === "buyer" || role === "partner";
      expect(response.status, role).toBe(allowed ? 200 : role === "anonymous" ? 401 : 404);
      if (allowed) {
        expect(Object.keys(raw.data).sort()).toEqual(["stepId", "title", "eligible", "expectedVersion", "expectedProposalHash", "date", "source"].sort());
        expect(raw.data).toMatchObject({ stepId: f.step.id, title: f.step.title, eligible: true,
          expectedVersion: f.detail.completion.version, date: { kind: "proposed", on: "2026-11-07" } });
        expect(raw.data.expectedProposalHash).toMatch(/^[a-f0-9]{64}$/);
        expect(JSON.stringify(raw)).not.toMatch(/"proposal"|"convention"|"inputs"|contextKey|semanticKey|recordedByUserId|@example\.com/);
      } else expect(raw).toEqual({ ok: false, code: role === "anonymous" ? "unauthenticated" : "not_found" });
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(await Promise.all([f.db.select().from(steps), f.db.select().from(planEvents), f.db.select().from(planStepOrigins)])).toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("requires exactly one bounded expectedVersion query after target admission and ignores unknown keys", async () => {
    const f = await fixture(), { GET } = await api();
    for (const query of ["", "?unrelated=yes", "?expectedVersion=", "?expectedVersion=a&expectedVersion=b", `?expectedVersion=${"x".repeat(4097)}`]) {
      const response = await GET(f.request("buyer", "GET", query), f.context());
      expect(response.status, query.slice(0, 60)).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "validation", field: "expectedVersion" });
    }
    for (const id of ["malformed", crypto.randomUUID()]) {
      const response = await GET(f.request("buyer", "GET", "", undefined, id), f.context(id));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ ok: false, code: "not_found" });
    }
    const response = await GET(f.request("buyer", "GET", `?unknown=yes&expectedVersion=${encodeURIComponent(f.detail.completion.version)}`), f.context());
    expect(response.status).toBe(200);
  });

  it("rejects a supplied version different from the displayed detail even when detail and proposal agree", async () => {
    const f = await fixture(), { GET } = await api();
    const response = await GET(f.request("buyer", "GET", "?expectedVersion=some-other-opaque-version"), f.context());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "stale_step" });
  });

  it("rejects detail/proposal disagreement caused by an actual Step edit between the reads", async () => {
    const f = await fixture(), { GET } = await api();
    const original = screen.readPlanStepDetail;
    vi.spyOn(screen, "readPlanStepDetail").mockImplementationOnce(async (...args) => {
      const detail = await original(...args);
      await f.db.update(steps).set({ title: "CHANGED_AFTER_DISPLAY", updatedAt: new Date(Date.now() + 100) }).where(eq(steps.id, f.step.id));
      return detail;
    });
    const response = await GET(f.request(), f.context());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "stale_step" });
  });

  it.each(["removed", "changed-role", "fenced", "deleted"] as const)("denies consent when its final scope check finds %s", async change => {
    const f = await fixture(), { GET } = await api(), original = dates.readStepDateProposal;
    vi.spyOn(dates, "readStepDateProposal").mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      if (change === "fenced") await f.db.update(searches).set({ deletionRequestId: crypto.randomUUID() }).where(eq(searches.id, f.search.id));
      else if (change === "deleted") await f.db.delete(steps).where(eq(steps.id, f.step.id));
      else await f.db.update(memberships).set(change === "removed" ? { removedAt: new Date() } : { role: "partner" }).where(eq(memberships.userId, f.people.buyer));
      return result;
    });
    const response = await GET(f.request(), f.context());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "not_found" });
  });

  it("confirms the current proposal through POST and returns only stepId with Plan cache invalidation", async () => {
    const f = await fixture(), { GET, POST, schemas } = await api();
    const view = await consent(f, GET);
    const response = await POST(f.request("partner", "POST", "", { ...mutation(), expectedVersion: view.expectedVersion, expectedProposalHash: view.expectedProposalHash }), f.context());
    expect(response.status).toBe(200);
    const raw = await response.json();
    expect(raw).toEqual({ ok: true, data: { stepId: f.step.id } });
    schemas.planMutationResponseSchema.parse(raw);
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBe("2026-11-07");
    expect(revalidatePath).toHaveBeenCalledWith(`/s/${f.search.id}/plan`, "layout");
  });

  it("retains successful same-actor receipt replay after archive while refusing new intents and another actor", async () => {
    const f = await fixture(), { GET, POST } = await api();
    const view = await consent(f, GET), input = { ...mutation(), expectedVersion: view.expectedVersion, expectedProposalHash: view.expectedProposalHash };
    expect((await POST(f.request("buyer", "POST", "", input), f.context())).status).toBe(200);
    await f.db.update(planStepOrigins).set({ earlierAt: new Date() }).where(eq(planStepOrigins.stepId, f.step.id));
    const before = await f.db.select().from(planEvents);
    const replay = await POST(f.request("buyer", "POST", "", input), f.context());
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ ok: true, data: { stepId: f.step.id } });
    expect(await f.db.select().from(planEvents)).toEqual(before);
    const other = await POST(f.request("partner", "POST", "", input), f.context());
    expect(other.status).toBe(400);
    expect(await other.json()).toEqual({ ok: false, code: "validation" });
    const fresh = await POST(f.request("buyer", "POST", "", { ...input, ...mutation() }), f.context());
    expect(fresh.status).toBe(409);
    expect(await fresh.json()).toEqual({ ok: false, code: "step_read_only" });
  });

  it("refuses a changed proposal hash without echoing its raw calculation or invalidating cache", async () => {
    const f = await fixture(), { GET, POST } = await api();
    const view = await consent(f, GET);
    await f.anchor("2026-11-03");
    vi.mocked(revalidatePath).mockClear();
    const response = await POST(f.request("buyer", "POST", "", { ...mutation(), expectedVersion: view.expectedVersion, expectedProposalHash: view.expectedProposalHash }), f.context());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "stale_proposal" });
    expect((await f.db.select().from(steps).where(eq(steps.id, f.step.id)))[0].dueOn).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("checks household target scope before POST body parsing and rejects forged confirmation fields", async () => {
    const f = await fixture(), { POST } = await api();
    for (const role of ["buyer", "partner", "family", "realtor", "removed", "nonmember", "anonymous"] as const) {
      const response = await POST(f.request(role, "POST", "", { invalid: true }), f.context());
      expect(response.status, role).toBe(role === "buyer" || role === "partner" ? 400 : role === "anonymous" ? 401 : 404);
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("identifies invalid date guard fields without assigning an unknown-key refusal to a field", async () => {
    const f = await fixture(), { POST } = await api();
    const valid = { ...mutation(), expectedVersion: f.detail.completion.version, expectedProposalHash: "0".repeat(64) };
    const before = await Promise.all([f.db.select().from(steps), f.db.select().from(planEvents)]);
    for (const [patch, field] of [
      [{ mutationId: "invalid", expectedVersion: "", actor: "FORGED_ACTOR" }, "mutationId"],
      [{ expectedVersion: "", extra: true }, "expectedVersion"],
      [{ actor: "FORGED_ACTOR" }, undefined],
    ] as const) {
      const response = await POST(f.request("buyer", "POST", "", { ...valid, ...patch }), f.context());
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, code: "validation", ...(field ? { field } : {}) });
    }
    expect(await Promise.all([f.db.select().from(steps), f.db.select().from(planEvents)])).toEqual(before);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
