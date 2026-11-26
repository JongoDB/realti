import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "drizzle-orm";
import { plans, steps, planEvents } from "@/lib/db/schema";
import * as screen from "@/lib/plans/screen";
import { readPlanChanges } from "@/lib/plans/review";
import PlanPage from "@/app/s/[searchId]/plan/page";
import PlanStepPage from "@/app/s/[searchId]/plan/steps/[stepId]/page";
import { PlanControls } from "@/app/s/[searchId]/plan/plan-controls";
import { planCopy } from "@/lib/copy/plan";
import { resetApp } from "../helpers/db";
import { changesFixture } from "./changes-fixtures";

const f = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/request-reads", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/request-reads")>(), getRenderSession: f.session,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }), notFound: () => { throw new Error("NEXT_NOT_FOUND"); }, redirect: () => { throw new Error("NEXT_REDIRECT"); } }));
function elements(node: ReactNode): ReactElement<{ children?: ReactNode; view?: unknown }>[] {
  return Children.toArray(node).flatMap(child => isValidElement<{ children?: ReactNode; view?: unknown }>(child) ? [child, ...elements(child.props.children)] : []);
}
async function fixture() {
  const value = await changesFixture();
  f.session.mockResolvedValue({ user: { id: value.people.buyer } });
  return value;
}
const page = (id: string) => PlanPage({ params: Promise.resolve({ searchId: id }), searchParams: Promise.resolve({}) });
describe("docs/specs/plan.md · Plan rendering failures and projection", () => {
  beforeEach(resetApp);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  it("keeps the stored Plan readable when saved intake has an unknown schema version", async () => {
    const value = await fixture();
    await value.db.execute(sql`update plans set facts=jsonb_set(facts,'{intake,schemaVersion}','99'::jsonb) where id=${value.plan.id}`);
    const before = await Promise.all([value.db.select().from(plans), value.db.select().from(steps), value.db.select().from(planEvents)]);
    expect(await screen.readPlanScreen(value.people.buyer, value.search.id)).toMatchObject({ ok: true, mode: "stored" });
    expect(await readPlanChanges(value.people.buyer, value.search.id)).toMatchObject({ ok: false, code: "intake_unreadable" });
    const html = renderToStaticMarkup(await page(value.search.id));
    expect(html).toContain(planCopy.screenTitle); expect(html).toContain(planCopy.unreadable);
    expect(html).toContain(value.step.title);
    expect(await Promise.all([value.db.select().from(plans), value.db.select().from(steps), value.db.select().from(planEvents)])).toEqual(before);
  });
  it("sends only command inputs and capability flags to the client Plan controls", async () => {
    const value = await fixture(), result = await page(value.search.id);
    const control = elements(result).find(element => element.type === PlanControls);
    expect(control).toBeDefined();
    const input = control!.props.view as Record<string, unknown>;
    expect(Object.keys(input).sort()).toEqual(["canBuild", "canRefresh", "canUseHome", "context", "revision"]);
    expect(Object.keys(input.context as object).sort()).toEqual(["addressKey", "id"]);
  });
  it("connects guarded document metadata and required-copy guidance to the real detail page", async () => {
    const value = await fixture(), detail = await screen.readPlanStepDetail(value.people.buyer, value.search.id, value.step.id);
    if (!detail.ok) throw new Error("detail fixture required");
    vi.spyOn(screen, "readPlanStepDetail").mockResolvedValue({ ...detail, documents: [{ title: "Lender paperwork", available: true, metadataOnly: true }], requiredDocumentRole: "lender" });
    const result = await PlanStepPage({ params: Promise.resolve({ searchId: value.search.id, stepId: value.step.id }), searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(result);
    expect(html).toContain("Lender paperwork"); expect(html).toContain(planCopy.fileNotOnFile);
    expect(html).toContain(planCopy.missingDocument("lender"));
  });
  it("shows the same public required-copy guidance in an ID-free home preview", async () => {
    const value = await fixture(), current = await screen.readPlanScreen(value.people.buyer, value.search.id, null);
    if (!current.ok || current.mode !== "preview") throw new Error("preview fixture required");
    const preview = { ...current.preview, steps: current.preview.steps.map((row, index) => index ? row : { ...row, requiredDocumentRole: "lender" }) };
    vi.spyOn(screen, "readPlanScreen").mockResolvedValue({ ...current, preview });
    const html = renderToStaticMarkup(await page(value.search.id));
    expect(html).toContain(planCopy.missingDocument("lender"));
    expect(html).not.toContain(value.step.id);
  });
  it("does not claim that unfinished work is absent when main work exists but none is actionable", async () => {
    const value = await fixture(), current = await screen.readPlanScreen(value.people.buyer, value.search.id);
    if (!current.ok || current.mode !== "stored") throw new Error("stored fixture required");
    vi.spyOn(screen, "readPlanScreen").mockResolvedValue({ ...current, nextUp: null, groups: { ...current.groups, open: current.groups.open.map(row => ({ ...row, canChange: false })) } });
    const html = renderToStaticMarkup(await page(value.search.id));
    expect(html).toContain(value.step.title); expect(html).not.toContain(planCopy.noUnfinished);
  });
  it.each(["proposed", "unresolved"] as const)("labels %s date rows with who can confirm them and labels the UTC as-of fallback", async kind => {
    const value = await fixture(), current = await screen.readPlanScreen(value.people.buyer, value.search.id);
    if (!current.ok || current.mode !== "stored") throw new Error("stored fixture required");
    const open = current.groups.open.map(row => row.id === value.step.id ? { ...row, source: { ...row.source, askRole: "lender", inputAsOfZone: "UTC" }, date: { ...row.date, kind, on: kind === "proposed" ? "2030-01-02" : null, missing: kind === "unresolved" ? ["Confirm planning anchor with your lender."] : [] } } : row);
    vi.spyOn(screen, "readPlanScreen").mockResolvedValue({ ...current, groups: { ...current.groups, open } });
    const html = renderToStaticMarkup(await page(value.search.id));
    expect(html).toContain("Confirm the date and its inputs with your lender");
    expect(html).toContain(" · UTC");
    if (kind === "unresolved") {
      const start = html.indexOf(`id="step-${value.step.id}"`);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(html.slice(start, html.indexOf("</li>", start))).toContain("Confirm planning anchor with your lender.");
    }
  });
});
