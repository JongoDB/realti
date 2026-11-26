import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { apiFixture, apiRoles } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import { generatePlan } from "../../lib/plans/generation";
import { createStep } from "../../lib/steps/commands";
import { sql } from "drizzle-orm";

type Handler = (request: Request, context: { params: Promise<{ searchId: string }> }) => Promise<Response>;
async function api() {
  const routePath = "../../app/api/v1/searches/[searchId]/plan/route";
  const route = await import(routePath).catch(() => ({})) as { GET?: Handler };
  expect(route.GET, "99d provides the passive Plan GET").toBeTypeOf("function");
  const schemaPath = "../../lib/api/v1/plan";
  const schemas = await import(schemaPath) as { planResponseSchema: z.ZodType };
  return { GET: route.GET!, schema: schemas.planResponseSchema };
}

describe("docs/specs/native-apps.md", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("returns the Plan and only the Step actions each role may take", async () => {
    const f = await apiFixture();
    expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    const made = await createStep(f.actors.buyer.userId, f.searchId, {
      title: "PRIVATE_STORED_PLAN_STEP", reason: "PRIVATE_HOUSEHOLD_REASON",
      ownerRole: "lender", domain: "financing",
    });
    expect(made).toMatchObject({ ok: true });
    if (!made.ok) throw new Error(made.code);
    const { GET, schema } = await api();
    for (const role of apiRoles) {
      const request = nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/plan`, {
        headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
      }));
      const response = await GET(request, { params: Promise.resolve({ searchId: f.searchId }) });
      const raw = await response.json();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      const denied = role === "anonymous" ? "unauthenticated" : ["family", "removed", "nonmember"].includes(role) ? "not_found" : null;
      if (denied) {
        expect(response.status).toBe(denied === "unauthenticated" ? 401 : 404);
        expect(raw).toEqual({ ok: false, code: denied });
      } else {
        expect(response.status, role).toBe(200);
        expect(raw).toMatchObject({ ok: true, data: { searchId: f.searchId, viewer: { role } } });
        const wire = JSON.stringify(raw);
        expect(wire).not.toMatch(/@example\.com|recordedByUserId|contextKey|addressKey|semanticKey|inputHash|assignedUserId|"facts"/);
        if (role === "realtor") {
          expect(raw.data.mode).toBe("preview");
          for (const key of ["groups", "counts", "completion", "history", "review"]) expect(Object.hasOwn(raw.data, key)).toBe(false);
          expect(wire).not.toContain(made.stepId);
          expect(wire).not.toMatch(/PRIVATE_STORED_PLAN_STEP|PRIVATE_HOUSEHOLD_REASON|expectedVersion/);
          expect(raw.data.preview.steps.length).toBeGreaterThan(0);
        } else {
          expect(raw.data.mode).toBe("stored");
          const row = raw.data.groups.open.find((item: { id: string }) => item.id === made.stepId);
          expect(row).toMatchObject({ title: "PRIVATE_STORED_PLAN_STEP", ownerRole: "lender", status: "todo" });
          expect(row.actions.map((action: { key: string }) => action.key)).toEqual(["start", "complete"]);
        }
      }
      schema.parse(raw);
    }
  });

  it("keeps repeated preview, stored and Step HTTP reads passive across the write ledger", async () => {
    const f = await apiFixture(), { GET } = await api();
    const tables = ["plans", "steps", "plan_step_origins", "plan_events", "participants", "memberships", "documents", "rule_jobs", "rule_source_snapshots", "rule_source_observations"];
    const snapshot = () => Promise.all(tables.map(name => f.db.execute(sql`select row_to_json(t)::text as row from ${sql.identifier(name)} t order by row_to_json(t)::text`)));
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No provider work belongs to a Plan GET"));
    const get = (suffix = "") => GET(nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/plan${suffix}`, {
      headers: { "X-Realti-App": "test", cookie: f.actors.buyer.cookie },
    })), { params: Promise.resolve({ searchId: f.searchId }) });
    let before = await snapshot();
    for (let i = 0; i < 2; i++) expect(await (await get()).json()).toMatchObject({ ok: true, data: { mode: "preview" } });
    expect(await snapshot()).toEqual(before);
    expect(await generatePlan(f.actors.buyer.userId, f.searchId, { mutationId: crypto.randomUUID() })).toMatchObject({ ok: true });
    const made = await createStep(f.actors.buyer.userId, f.searchId, { title: "Passive Step", reason: "No write on read", ownerRole: "buyer", domain: "general" });
    if (!made.ok) throw new Error(made.code);
    const { GET: stepGet } = await import("../../app/api/v1/searches/[searchId]/plan/steps/[stepId]/route");
    before = await snapshot();
    for (let i = 0; i < 2; i++) {
      expect(await (await get()).json()).toMatchObject({ ok: true, data: { mode: "stored" } });
      const response = await stepGet(nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/plan/steps/${made.stepId}`, {
        headers: { "X-Realti-App": "test", cookie: f.actors.buyer.cookie },
      })), { params: Promise.resolve({ searchId: f.searchId, stepId: made.stepId }) });
      expect(response.status).toBe(200);
    }
    expect(await snapshot()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the displayed home query without persisting a selection and refuses repeated or foreign scope", async () => {
    const f = await apiFixture(), { GET } = await api();
    for (const [query, expected] of [["?homeId=", 200], [`?homeId=${f.homeId}&future=ignored`, 200], ["?homeId=bad", 404], [`?homeId=${crypto.randomUUID()}`, 404], [`?homeId=${f.homeId}&homeId=${f.homeId}`, 404]] as const) {
      const response = await GET(nextNodeRequest(new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/plan${query}`, {
        headers: { "X-Realti-App": "test", cookie: f.actors.buyer.cookie },
      })), { params: Promise.resolve({ searchId: f.searchId }) });
      expect(response.status, query).toBe(expected);
      const raw = await response.json();
      if (expected === 404) expect(raw).toEqual({ ok: false, code: "not_found" });
      else expect(raw).toMatchObject({ ok: true, data: { mode: "preview", context: query === "?homeId=" ? null : { id: f.homeId } } });
    }
  });
});
