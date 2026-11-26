import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { statePackSchema } from "../../lib/state-rules/model";
import { importStatePack, readImportedPacks } from "../../lib/state-rules/packs";
import { confirmRule } from "../../lib/state-rules/review";
import { actorId, resetStorage } from "./storage-fixtures";

const at = new Date("2026-11-26T12:00:00Z");
const candidatePath = new URL("../../data/state-packs/PA/1.json", import.meta.url);
let db: PGlite;

describe("docs/specs/state-pa.md: statewide candidate and owner authority", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at);
    for (const name of ["AI_GATEWAY_API_KEY", "ANTHROPIC_API_KEY", "FIRECRAWL_API_KEY"]) vi.stubEnv(name, "");
    vi.stubEnv("RULES_LIVE_ENABLED", "false");
    vi.stubEnv("RULES_AI_INITIAL_BUDGET_USD", "0"); vi.stubEnv("RULES_AI_MONTHLY_BUDGET_USD", "0");
    db = await resetStorage();
  });
  afterEach(async () => { await db?.close(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("PA candidate loads with drafting off and cannot claim confirmation", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected provider access"));
    const pack = statePackSchema.parse(JSON.parse(readFileSync(candidatePath, "utf8")));
    expect(pack).toMatchObject({ schemaVersion: 1, state: "PA", release: 1, fixtureOnly: false });
    expect(pack.rules.length).toBeGreaterThan(0);
    expect(pack.rules.every(rule => rule.status === "AI-drafted" && rule.reviewer === null && rule.lastVerifiedAt === null)).toBe(true);
    expect(pack.readiness).toHaveLength(8);
    expect(pack.readiness.every(item => item.status === "pending" && item.reviewer === null && item.reviewedAt === null)).toBe(true);
    const connect = vi.fn(async () => { throw new Error("Dry-run must not connect" ); });
    expect(await importStatePack(pack, { connect })).toMatchObject({ mode: "dry-run", conflicts: [] });
    expect(connect).not.toHaveBeenCalled();

    // A file is never an authority, including a malicious confirmation claim.
    const claimed = structuredClone(pack);
    for (const rule of claimed.rules) {
      rule.status = "Confirmed"; rule.lastVerifiedAt = at.toISOString();
      rule.reviewer = { userId: actorId, displayName: "File claim", confirmedAt: at.toISOString(), basis: "Untrusted file claim" };
    }
    await importStatePack(claimed, { apply: true, databaseUrl: "postgresql://localhost/isolated-test", importedBy: actorId, connect: async () => db });
    const [loaded] = await readImportedPacks(db);
    expect((await db.query<{ origin: string }>("SELECT origin FROM state_rule_versions")).rows.every(row => row.origin === "import")).toBe(true);
    expect(loaded.rules.every(rule => rule.status === "AI-drafted" && rule.reviewer === null && rule.lastVerifiedAt === null)).toBe(true);
    const rule = loaded.rules.find(rule => rule.ruleId === "PA.agency.consumer-notice")!;
    expect(rule).toBeDefined();
    expect(await confirmRule(db, { userId: actorId, email: "owner@example.invalid" }, {
      ruleId: rule.ruleId, version: rule.version, expectedRevision: 1, basis: "Checking is still required",
    }, { RULES_ADMIN_EMAIL: "owner@example.invalid" }, at)).toMatchObject({ ok: false });
    expect((await db.query<{ status: string }>("SELECT status FROM rule_status_projection")).rows.every(row => row.status === "AI-drafted")).toBe(true);
    for (const table of ["rule_checks", "rule_jobs", "rule_usage"])
      expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });
});
