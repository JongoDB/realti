import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { memberships, ruleCorrections } from "@/lib/db/schema";
import { importStatePack } from "@/lib/state-rules/packs";
import { correctionRoles, correctionTopics } from "@/lib/state-rules/correction-fields";
import { roles, topics } from "@/lib/state-rules/model";
import { correctionCap } from "@/lib/limits";
import { correctionCopy } from "@/lib/copy/state-rules";
import { correctionInput } from "@/components/realti/plan/suggest-correction";
import { insertUser, resetApp } from "../helpers/db";
import { changesFixture } from "../plans/changes-fixtures";

// docs/specs/state-rules.md § Owner review and Suggest a correction (RLT-40).
type Fixture = Awaited<ReturnType<typeof changesFixture>>;
const pin = { ruleId: "PA.plan.review", ruleVersion: "1" };
const canary = "PRIVATE-HOUSEHOLD-CANARY";

async function api() {
  const path = "../../lib/state-rules/corrections";
  const loaded = await import(path).catch(() => ({})) as Partial<typeof import("../../lib/state-rules/corrections")>;
  expect(loaded.submitCorrection, "the correction intake is exported").toBeTypeOf("function");
  return loaded as typeof import("../../lib/state-rules/corrections");
}

async function withImportedPack(f: Fixture) {
  const db = (f.db as unknown as { $client: PGlite }).$client;
  await importStatePack(f.pack(), { apply: true, databaseUrl: "postgresql://fixture@localhost/fixture", importedBy: f.people.buyer, connect: async () => db as never });
  return f;
}

const valid = (extra: Record<string, unknown> = {}) => ({ ...pin, category: "deadline", field: "effectiveFrom", value: { type: "date", value: "2026-02-03" }, ...extra });

describe("docs/specs/state-rules.md › Suggest a correction", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    await resetApp();
    // resetApp leaves RULES storage alone; corrections from an earlier case must not count.
    await getDb().execute(sql`truncate table rule_corrections`);
    fetchSpy = vi.fn(async () => { throw new Error("network is not allowed"); });
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("structured correction, rate cap and no network", async () => {
    const f = await withImportedPack(await changesFixture()), { submitCorrection } = await api();
    const first = await submitCorrection(f.people.agent, f.search.id, valid());
    expect(first).toMatchObject({ ok: true, message: correctionCopy.correctionReceived });
    expect(correctionCopy.correctionReceived).toBe("Correction received. This does not change the guide yet.");
    const [row] = await f.db.select().from(ruleCorrections);
    expect(row).toMatchObject({ ruleId: "PA.plan.review", version: 1, submitterId: f.people.agent, submitterRole: "agent", submitterAttribution: "recorded",
      category: "deadline", field: "effectiveFrom", suggestedValue: { type: "date", value: "2026-02-03" }, sourceId: null, locator: null, state: "pending" });
    if (!first.ok) throw new Error(first.code);
    expect(first.receiptId).toBe(row.id);

    for (let i = 1; i < correctionCap.perDay; i++) expect(await submitCorrection(f.people.agent, f.search.id, valid({ category: "wording", field: "statement", value: undefined }))).toMatchObject({ ok: true });
    expect(await submitCorrection(f.people.agent, f.search.id, valid())).toEqual({ ok: false, code: "rate_limited" });
    expect(await f.db.select().from(ruleCorrections)).toHaveLength(correctionCap.perDay);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("accepts a permitted registered source and a numeric locator, and nothing free-form", async () => {
    const f = await withImportedPack(await changesFixture()), { submitCorrection, correctionOptions } = await api();
    const options = await correctionOptions(f.people.agent, f.search.id, pin);
    if (!options.ok) throw new Error(options.code);
    expect(options.sources.length).toBeGreaterThan(0);
    for (const source of options.sources) expect(Object.keys(source).sort()).toEqual(["sourceId", "title", "url"]);
    const sourceId = options.sources[0].sourceId;
    expect(await submitCorrection(f.people.agent, f.search.id, valid({ category: "source_or_status", field: "citations", value: undefined, sourceId, locator: { kind: "page", value: 4 } }))).toMatchObject({ ok: true });

    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => { lines.push(String(line)); });
    vi.spyOn(console, "warn").mockImplementation((line: unknown) => { lines.push(String(line)); });
    for (const bad of [
      valid({ note: canary }),
      valid({ value: { type: "date", value: canary } }),
      valid({ value: { type: "text", value: canary } }),
      valid({ field: "household", value: undefined }),
      valid({ category: "other" }),
      valid({ field: "phase", value: { type: "enum", value: canary } }),
      valid({ sourceId: canary }),
      valid({ locator: { kind: "page", value: 0 } }),
      valid({ locator: { kind: "clause", value: canary } }),
      { ...valid(), ruleVersion: "x" },
    ]) expect(await submitCorrection(f.people.agent, f.search.id, bad)).toEqual({ ok: false, code: "validation" });
    expect(await submitCorrection(f.people.agent, f.search.id, valid({ field: "phase", value: { type: "enum", value: "closing" } }))).toMatchObject({ ok: true });
    expect(await f.db.select().from(ruleCorrections)).toHaveLength(2);
    expect(lines.join("\n")).not.toContain(canary);
  });

  it("the form's input is exactly what the intake accepts", async () => {
    const f = await withImportedPack(await changesFixture()), { submitCorrection } = await api();
    const form = { pin, category: "deadline", field: "effectiveFrom" as const, value: "2026-03-04", sourceId: "", locatorKind: "section" as const, locator: "" };
    expect(correctionInput(form)).toEqual({ ...pin, category: "deadline", field: "effectiveFrom", value: { type: "date", value: "2026-03-04" } });
    expect(correctionInput({ ...form, field: "statement", value: "ignored", locator: "12" })).toEqual({ ...pin, category: "deadline", field: "statement", locator: { kind: "section", value: 12 } });
    expect(correctionInput({ ...form, field: "effect", value: "45" })).toMatchObject({ value: { type: "number", value: 45 } });
    for (const input of [correctionInput(form), correctionInput({ ...form, field: "phase", value: "closing" }), correctionInput({ ...form, field: "statement", value: "", locator: "3" })])
      expect(await submitCorrection(f.people.agent, f.search.id, input)).toMatchObject({ ok: true });
  });

  it("keeps the client-safe enum copies equal to the rule model", () => {
    expect(correctionRoles).toEqual(roles);
    expect(correctionTopics).toEqual(topics);
  });

  it("only an active agent who can see that rule in their preview may submit", async () => {
    const f = await withImportedPack(await changesFixture()), { submitCorrection } = await api();
    const stranger = await insertUser("stranger@example.com");
    expect(await submitCorrection(null, f.search.id, valid())).toEqual({ ok: false, code: "unauthenticated" });
    for (const actor of [f.people.buyer, f.people.partner, f.people.family]) expect(await submitCorrection(actor, f.search.id, valid())).toEqual({ ok: false, code: "forbidden" });
    for (const actor of [stranger.id, f.people.attorney]) expect(await submitCorrection(actor, f.search.id, valid())).toEqual({ ok: false, code: "not_found" });
    // A rule the agent cannot see in this search's preview.
    expect(await submitCorrection(f.people.agent, f.search.id, valid({ ruleId: "PA.not.previewed" }))).toEqual({ ok: false, code: "not_found" });
    expect(await submitCorrection(f.people.agent, f.search.id, valid({ ruleVersion: "2" }))).toEqual({ ok: false, code: "not_found" });
    await f.db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, f.people.agent));
    expect(await submitCorrection(f.people.agent, f.search.id, valid())).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(ruleCorrections)).toHaveLength(0);
  });
});
