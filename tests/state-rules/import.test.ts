import { seed } from "../deals/fixtures";
import { toCoreFields } from "../../lib/state-rules/periods";
import { confirmed } from "../fixtures/state-packs/builders";
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import tx from "../fixtures/state-packs/TX/1.json";
import {
  importStatePack,
  importedRuleWarnings,
  readImportedPacks,
} from "../../lib/state-rules/packs";

import {
  actorId,
  publicPack,
  resetStorage,
} from "./storage-fixtures";
import {
  statePackSchema,
  ruleContentHash,
  hashText,
} from "../../lib/state-rules/model";
import { createRuleEngine } from "../../lib/state-rules/evaluate";
import { Client } from "pg";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { importPackCli } from "../../scripts/import-state-pack";
import * as snapshots from "../helpers/db-snapshot.mjs";

let db: PGlite;
async function resetDatabase() {
  const previous = db;
  // Test bodies run only after a successful reset. A failed replacement must
  // leave no closed clone for the next hook (or teardown) to close again.
  db = undefined!;
  db = await resetStorage(previous);
}
beforeEach(resetDatabase);
afterAll(async () => {
  await db?.close();
});
const apply = (pack: unknown) =>
  importStatePack(pack, {
    apply: true,
    databaseUrl: "postgresql://localhost/isolated-test",
    importedBy: actorId,
    connect: async () => db,
  });
const count = async (table: string) =>
  (
    await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${table}`,
    )
  ).rows[0].count;

describe("docs/specs/state-rules.md: reviewed pack import", () => {
  it("RLT-112: a failed storage clone preserves its error and the next reset recovers", async () => {
    const original = db;
    const failure = new Error("Injected storage clone failure");
    const clone = vi
      .spyOn(snapshots, "createTestDatabase")
      .mockRejectedValueOnce(failure);
    try {
      await expect(resetDatabase()).rejects.toBe(failure);
      expect(original.closed).toBe(true);
      await resetDatabase();
      expect(db).not.toBe(original);
      expect(
        (await db.query('SELECT id FROM public."user" WHERE id=$1', [actorId]))
          .rows,
      ).toEqual([{ id: actorId }]);
    } finally {
      clone.mockRestore();
      // Let teardown run even when the regression leaves the old clone closed.
      if (db?.closed) db = undefined!;
    }
  });
  it("state-rules.md: pack import dry-runs without writes or provider calls", async () => {
    // Real public evidence from the pure-engine fixture, tested only in memory.
    const pack = publicPack();
    const connect = vi.fn(() => {
      throw new Error("Unexpected database access");
    });
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected network"));
    try {
      const result = await importStatePack(pack, { connect });
      expect(result.mode).toBe("dry-run");
      expect(result.rules).toContainEqual(
        expect.objectContaining({ ruleId: "TX.forms.review", version: 1 }),
      );
      expect(result.conflicts).toEqual([]);
      expect(result.inserts.state_rule_versions).toBe(pack.rules.length);
      expect(connect).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });
});

describe("docs/specs/state-rules.md: pack persistence", () => {
  it("unchanged input is idempotent, including observations and attribution", async () => {
    const p = publicPack();
    const first = await apply(p);
    const release = (await db.query("SELECT * FROM state_pack_releases")).rows;
    expect(first.inserts.state_rule_versions).toBe(1);
    const second = await apply(p);
    expect(Object.values(second.inserts).every((n) => n === 0)).toBe(true);
    expect((await db.query("SELECT * FROM state_pack_releases")).rows).toEqual(
      release,
    );
    expect(await count("rule_source_observations")).toBe(1);
    expect(await count("rule_version_sources")).toBe(1);
    expect(await count("state_readiness")).toBe(8);
  });
  it("changed immutable content under the same ID/version or release is rejected", async () => {
    const p = publicPack();
    await apply(p);
    p.release++;
    p.rules[0].statement = "Changed content";
    await expect(apply(p)).rejects.toThrow(/Rule content conflict/);
    expect(await count("state_pack_releases")).toBe(1);
    p.rules[0].version++;
    p.release = 1;
    await expect(apply(p)).rejects.toThrow(/Release content conflict/);
  });
  it("versions must increase and a stable ID cannot change effectiveAt", async () => {
    const p = publicPack();
    p.rules[0].version = 2;
    await apply(p);
    p.release = 2;
    p.rules[0].version = 1;
    await expect(apply(p)).rejects.toThrow(/versions must increase/);
    p.rules[0].version = 3;
    p.rules[0].effectiveAt = { eventKey: "events.contractEffective" };
    await expect(apply(p)).rejects.toThrow(
      /Stable rule ID changed effectiveAt/,
    );
    expect(await count("state_pack_releases")).toBe(1);
  });
  it("conflicting registered source details and snapshot content are rejected", async () => {
    const p = publicPack();
    await apply(p);
    p.release = 2;
    const changed = structuredClone(p);
    changed.sources[0].url = "https://example.org/different-source";
    await expect(apply(changed)).rejects.toThrow(
      /Registered source metadata conflict/,
    );
    const corrupt = structuredClone(p);
    corrupt.sources[0].snapshots[0].text += "changed";
    await expect(apply(corrupt)).rejects.toThrow(/Snapshot hash mismatch/);
    p.sources[0].snapshots[0].pages.push(99);
    await expect(apply(p)).rejects.toThrow(/Snapshot content conflict/);
    expect(await count("state_pack_releases")).toBe(1);
  });
  it("the shared engine rejects changed fact meanings across releases atomically", async () => {
    const p = publicPack();
    await apply(p);
    p.release = 2;
    const index = p.facts.findIndex((f) => f.key === "terms.optionDays");
    p.facts[index] = {
      key: "terms.optionDays",
      type: "text",
      label: "Changed meaning",
      askRole: "agent",
      maxLength: 200,
    };
    await expect(apply(p)).rejects.toThrow(
      /Cross-release pack validation failed/,
    );
    expect(await count("state_pack_releases")).toBe(1);
  });
  it("rejects fixture and synthetic packs before connecting", async () => {
    const connect = vi.fn();
    await expect(importStatePack(tx, { connect })).rejects.toThrow(
      /Fixture-only/,
    );
    const p = publicPack();
    p.sources[0].synthetic = true;
    await expect(importStatePack(p, { connect })).rejects.toThrow(/Synthetic/);
    expect(connect).not.toHaveBeenCalled();
  });
  it("rejects noncanonical or duplicate snapshot input before writes", async () => {
    const p = publicPack(),
      snapshot = p.sources[0].snapshots[0];
    snapshot.text += "\r\n";
    snapshot.hash = hashText(snapshot.text);
    p.rules[0].citations.forEach((c) => (c.snapshotHash = snapshot.hash));
    await expect(apply(p)).rejects.toThrow(/LF and Unicode NFC/);
    expect(await count("state_pack_releases")).toBe(0);
    const duplicate = publicPack();
    duplicate.sources[0].snapshots.push(
      structuredClone(duplicate.sources[0].snapshots[0]),
    );
    await expect(apply(duplicate)).rejects.toThrow(/Duplicate source snapshot/);
    expect(await count("state_pack_releases")).toBe(0);
  });
  it("unreferenced restricted snapshots cannot cross the import boundary", async () => {
    const p = publicPack();
    const source = structuredClone(p.sources[0]);
    source.sourceId = "unreferenced-restricted";
    source.rights = "members_only";
    p.sources.push(source);
    const connect = vi.fn();
    await expect(importStatePack(p, { connect })).rejects.toThrow(
      /Only permitted public/,
    );
    expect(connect).not.toHaveBeenCalled();
  });
  it("file readiness/reviewer claims cannot become imported authority or immutable personal data", async () => {
    const p = publicPack();
    for (const entry of p.readiness)
      Object.assign(entry, {
        status: "ready",
        reviewer: "File-claimed private name",
        reviewedAt: "2026-11-12T00:00:00Z",
        source: "https://example.org/review",
      });
    await apply(p);
    const release = (
      await db.query<{ pack: typeof p }>("SELECT pack FROM state_pack_releases")
    ).rows[0].pack;
    expect(
      release.readiness.every(
        (e) =>
          e.status === "pending" &&
          e.reviewer === null &&
          e.reviewedAt === null,
      ),
    ).toBe(true);
    expect(
      JSON.stringify(
        (await db.query("SELECT evidence FROM state_readiness")).rows,
      ),
    ).not.toContain("File-claimed private name");
    p.readiness.forEach((entry) => {
      entry.reviewer = "A different private name";
    });
    expect((await apply(p)).inserts.state_pack_releases).toBe(0);
  });
  it("replay cannot grant Confirmed or import a review/check timestamp", async () => {
    const p = publicPack();
    await apply(p);
    p.rules[0].status = "Confirmed";
    p.rules[0].reviewer = {
      userId: actorId,
      displayName: "Owner",
      confirmedAt: "2026-11-12T12:00:00Z",
      basis: "Informational export",
    };
    p.rules[0].lastVerifiedAt = "2026-11-12T12:00:00Z";
    await apply(p);
    const rows = (
      await db.query<{ envelope: (typeof p.rules)[0] }>(
        "SELECT envelope FROM state_rule_versions",
      )
    ).rows;
    expect(rows[0].envelope).toMatchObject({
      status: "AI-drafted",
      reviewer: null,
      lastVerifiedAt: null,
    });
    expect(
      (
        await db.query<{ pack: typeof p }>(
          "SELECT pack FROM state_pack_releases",
        )
      ).rows[0].pack.rules[0].reviewer,
    ).toBeNull();
  });
  it("records a separate import observation for unchanged evidence in another release, without claiming freshness", async () => {
    const p = publicPack();
    await apply(p);
    p.release++;
    await apply(p);
    expect(await count("rule_source_snapshots")).toBe(1);
    expect(await count("rule_source_observations")).toBe(2);
    const source = (
      await db.query("SELECT last_success_at,health FROM rule_sources")
    ).rows[0];
    expect(source).toEqual({ last_success_at: null, health: "unknown" });
  });
  it("a failed apply rolls back all new rows atomically", async () => {
    const p = publicPack();
    await db.exec(`CREATE FUNCTION fail_import_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
      CREATE TRIGGER fail_import_test BEFORE INSERT ON state_readiness FOR EACH ROW EXECUTE FUNCTION fail_import_test();`);
    try {
      await expect(apply(p)).rejects.toThrow(/injected failure/);
      for (const table of [
        "state_pack_releases",
        "state_rules",
        "state_rule_versions",
        "rule_sources",
        "rule_source_snapshots",
        "rule_source_observations",
        "rule_version_sources",
        "state_readiness",
      ])
        expect(await count(table)).toBe(0);
    } finally {
      await db.exec(
        "DROP TRIGGER fail_import_test ON state_readiness; DROP FUNCTION fail_import_test()",
      );
    }
    await expect(apply(p)).resolves.toMatchObject({ mode: "apply" });
  });
  it("dry-run can inspect an injected local database without writes and report conflicts", async () => {
    const p = publicPack();
    await apply(p);
    p.release++;
    p.rules[0].statement = "Changed";
    const report = await importStatePack(p, { inspect: db });
    expect(report.conflicts).toContain(
      "Rule content conflict: TX.forms.review/1",
    );
    expect(await count("state_pack_releases")).toBe(1);
  });
  it("CLI offers an offline preview and an explicitly read-only conflict check", async () => {
    const p = publicPack();
    await apply(p);
    p.release++;
    p.rules[0].statement = "Changed";
    const dir = await mkdtemp(join(tmpdir(), "rlt104-import-"));
    const path = join(dir, "pack.json");
    await writeFile(path, JSON.stringify(p));
    const connected = vi
      .spyOn(Client.prototype, "connect")
      .mockResolvedValue(undefined);
    const ended = vi
      .spyOn(Client.prototype, "end")
      .mockResolvedValue(undefined);
    // All SQL goes to PGlite; no socket or real database is used.
    const query = vi
      .spyOn(Client.prototype, "query")
      .mockImplementation(((statement: string, params?: unknown[]) =>
        db.query(statement, params)) as typeof Client.prototype.query);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const env = {
      DATABASE_URL: "postgresql://secret-user:secret-pass@127.0.0.1/isolated",
    };
    try {
      await importPackCli([path], env);
      expect(connected).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
      log.mockClear();
      await importPackCli([path, "--check-db"], env);
      expect(connected).toHaveBeenCalledOnce();
      expect(query).toHaveBeenCalledWith(
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      expect(query).toHaveBeenCalledWith("ROLLBACK");
      expect(log.mock.calls.flat().join("\n")).toContain(
        "Rule content conflict: TX.forms.review/1",
      );
      expect(log.mock.calls.flat().join("\n")).not.toMatch(
        /secret-user|secret-pass/,
      );
      expect(await count("state_pack_releases")).toBe(1);
    } finally {
      connected.mockRestore();
      ended.mockRestore();
      query.mockRestore();
      log.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("requires an explicit apply target and importer before connecting", async () => {
    const connect = vi.fn();
    await expect(
      importStatePack(publicPack(), { apply: true, connect }),
    ).rejects.toThrow(/explicit DATABASE_URL/);
    expect(connect).not.toHaveBeenCalled();
    await expect(
      importPackCli(["ignored.json", "--apply"], {}),
    ).rejects.toThrow(/explicit DATABASE_URL/);
  });
  it("account deletion preserves immutable content and erases importer attribution", async () => {
    await apply(publicPack());
    await db.query('DELETE FROM public."user" WHERE id=$1', [actorId]);
    expect(
      (
        await db.query(
          "SELECT imported_by,attribution FROM state_pack_releases",
        )
      ).rows[0],
    ).toEqual({ imported_by: null, attribution: "erased" });
    expect(await count("state_rule_versions")).toBe(1);
  });
});

function calendarPack() {
  const p = publicPack(),
    citation = p.rules[0].citations[0];
  p.rules[0].effectiveAt = { eventKey: "events.contractEffective" };
  p.rules[0].effectiveFrom = "2020-01-01";
  p.rules[0].effect = {
    kind: "period",
    anchor: "events.contractEffective",
    anchorChoice: null,
    offset: { days: 2, direction: "after" },
    count: "business",
    includeAnchor: false,
    calendarId: "test.calendar",
    calendarVersion: 1,
    roll: "none",
    cutoff: null,
    zone: "property",
  };
  p.calendars.push({
    calendarId: "test.calendar",
    version: 1,
    weekendDays: [0, 6],
    holidays: [],
    coverageStart: "2026-01-01",
    coverageEnd: "2027-12-31",
    citations: [citation],
  });
  return p;
}
describe("docs/specs/state-rules.md: calendar invalidation and effective versions", () => {
  it("a calendar-only import invalidates all dependent versions without recalculating pinned Steps; replay cannot clear the warning", async () => {
    const p = calendarPack();
    await apply(p);
    const second = structuredClone(p);
    second.release = 2;
    second.rules[0].version = 2;
    await apply(second);
    const ids = await seed(db);
    const effect = p.rules[0].effect;
    if (effect.kind !== "period") throw new Error("Expected period fixture");
    const fields = toCoreFields(p, effect, {
      "events.contractEffective": confirmed({
        on: "2026-11-03",
        at: null,
        zone: null,
      }),
      "home.timeZone": confirmed("America/Chicago", "professional_confirmed"),
    });
    expect(fields.due_on).toBe("2026-11-05");
    await db.query(
      `UPDATE steps SET title='Household edit',source_kind='state_rule',source_url=$1,source_quote=$2,
      source_locator=$3,source_rule_key=$4,source_rule_version='1',due_on=$5,period_days=$6,day_basis=$7,
      counts_from_key=$8,counts_from_on=$9,counting_convention=$10 WHERE id=ANY($11::uuid[])`,
      [
        p.sources[0].url,
        p.rules[0].citations[0].quote,
        JSON.stringify(p.rules[0].citations[0].locator),
        p.rules[0].ruleId,
        fields.due_on,
        fields.period_days,
        fields.day_basis,
        fields.counts_from_key,
        fields.counts_from_on,
        JSON.stringify(fields.counting_convention),
        [ids.open, ids.done, ids.otherSearchStep],
      ],
    );
    await db.query(
      "UPDATE deals SET status='terminated',terminated_on='2026-11-04' WHERE id=$1",
      [ids.deal2],
    );
    const before = (await db.query("SELECT * FROM steps ORDER BY id")).rows;
    expect(before).toHaveLength(4);
    const history = (
      await db.query("SELECT id,status,terminated_on FROM deals ORDER BY id")
    ).rows;
    const calendars = structuredClone(p);
    calendars.release = 3;
    calendars.rules = [];
    calendars.calendars[0].version = 2;
    await apply(calendars);
    expect(await importedRuleWarnings(db)).toEqual(
      [1, 2].map((version) =>
        expect.objectContaining({
          ruleId: p.rules[0].ruleId,
          version,
          status: "needs-re-check",
        }),
      ),
    );
    await apply(p);
    await apply(calendars);
    expect(await importedRuleWarnings(db)).toHaveLength(2);
    expect(
      (await readImportedPacks(db))
        .flatMap((p) => p.rules)
        .every((r) => r.status === "needs-re-check"),
    ).toBe(true);
    expect((await db.query("SELECT * FROM steps ORDER BY id")).rows).toEqual(
      before,
    );
    expect(
      (await db.query("SELECT calendar_version FROM rule_version_calendars"))
        .rows,
    ).toEqual([{ calendar_version: 1 }, { calendar_version: 1 }]);
    expect(
      (await db.query("SELECT id,status,terminated_on FROM deals ORDER BY id"))
        .rows,
    ).toEqual(history);
  });
  it("calendar evidence joins every dependent version alongside its direct sources", async () => {
    const p = calendarPack();
    const source = statePackSchema
      .parse(tx)
      .sources.find((s) => s.sourceId === "trec-fee")!;
    p.sources.push(source);
    p.calendars[0].citations = [
      {
        sourceId: source.sourceId,
        snapshotHash: source.snapshots[0].hash,
        quote: source.snapshots[0].text,
        locator: { section: "5A", page: 2 },
      },
    ];
    await apply(p);
    expect(
      (
        await db.query(
          "SELECT source_id FROM rule_version_sources ORDER BY source_id",
        )
      ).rows,
    ).toEqual([{ source_id: "trec-fee" }, { source_id: "trec-forms" }]);
  });
  it("calendar versions cannot be redefined across releases", async () => {
    const p = calendarPack();
    await apply(p);
    p.release++;
    p.rules = [];
    p.calendars[0].weekendDays = [0];
    await expect(apply(p)).rejects.toThrow(/Calendar content conflict/);
  });
  it("future-effective greatest-version selection precedes and is separate from status gating", async () => {
    const p = publicPack();
    p.rules[0].effectiveFrom = "2020-01-01";
    await apply(p);
    const future = structuredClone(p);
    future.release = 2;
    future.rules[0].version = 2;
    future.rules[0].effectiveFrom = "2027-01-01";
    await apply(future);
    const packs = await readImportedPacks(db);
    const checks = packs.flatMap((p) =>
      p.rules.map((r) => ({
        ruleId: r.ruleId,
        version: r.version,
        contentHash: ruleContentHash(r),
        result: "pass" as const,
      })),
    );
    const facts = {
      "home.state": {
        value: "TX",
        provenance: "household_confirmed" as const,
        asOf: "2026-11-12T00:00:00Z",
      },
      "terms.agentRelationship": {
        value: "represented",
        provenance: "household_confirmed" as const,
        asOf: "2026-11-12T00:00:00Z",
      },
    };
    const engine = createRuleEngine(packs, checks);
    expect(
      engine.evaluateRules(facts, "2026-12-31").proposals[0].rule.version,
    ).toBe(1);
    expect(
      engine.evaluateRules(facts, "2027-01-01").proposals[0].rule.version,
    ).toBe(2);
    packs[1].rules[0].status = "needs-re-check";
    const gated = createRuleEngine(packs, checks).evaluateRules(
      facts,
      "2027-01-01",
    );
    expect(gated.proposals).toHaveLength(0);
    expect(gated.gaps.map(gap => gap.text).join(" ")).toMatch(/selected version 2/);
  });
});
