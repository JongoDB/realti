import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

const require = createRequire(import.meta.url);
const cli = fileURLToPath(new URL("../../scripts/state-rules/coverage-report.ts", import.meta.url));
const directories: string[] = [];
const url = "postgresql://PRIVATE_USERNAME:PRIVATE_PASSWORD@no-network.invalid/PRIVATE_DATABASE";
const privateValues = ["PRIVATE_USERNAME", "PRIVATE_PASSWORD", "PRIVATE_DATABASE", "PRIVATE_HOUSEHOLD_NAME",
  "PRIVATE_PERSON_NAME", "private-person@example.invalid", "PRIVATE_USER_ID", "991 Private Street", "Private Postal City",
  "PRIVATE_HOME_SUMMARY", "998 Private Snapshot Street", "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];

type Audit = {
  connected: boolean; closed: boolean; statements: string[];
  settings: { read_only: string; isolation: string; lock_wait: string; statement_wait: string } | null;
};

// The real pg constructor still parses the synthetic URL. Only connect/query/end
// use a canonical disposable PGlite database; repository SQL and report run intact.
const preload = String.raw`
  import { Socket } from 'node:net';
  import { writeFileSync } from 'node:fs';
  import pg from ${JSON.stringify(pathToFileURL(require.resolve("pg")).href)};
  import { createTestDatabase } from ${JSON.stringify(new URL("../helpers/db-snapshot.mjs", import.meta.url).href)};
  const audit = { connected: false, closed: false, statements: [], settings: null };
  process.on('exit', () => writeFileSync(process.env.COVERAGE_AUDIT_FILE, JSON.stringify(audit)));
  Socket.prototype.connect = function () { throw Error('PRIVATE_SOCKET_ATTEMPT'); };
  pg.Client.prototype.connect = async function () {
    audit.connected = true;
    this.fixture = await createTestDatabase();
    if (process.env.COVERAGE_FIXTURE !== 'populated') return;
    const actor = 'PRIVATE_USER_ID', search = '11111111-1111-4111-8111-111111111111';
    const first = '22222222-2222-4222-8222-222222222222';
    await this.fixture.query('INSERT INTO "user"(id,name,email,email_verified,created_at,updated_at) VALUES ($1,$2,$3,true,$4,$4)',
      [actor,'PRIVATE_PERSON_NAME','private-person@example.invalid','2026-11-26T12:00:00Z']);
    await this.fixture.query('INSERT INTO searches(id,owner_user_id,name) VALUES ($1,$2,$3)', [search,actor,'PRIVATE_HOUSEHOLD_NAME']);
    const { addressKey, newLookup } = await import(${JSON.stringify(new URL("../../lib/jurisdictions/model.ts", import.meta.url).href)});
    const address = { addressLine: '991 Private Street', city: 'Private Postal City', state: 'PA', zip: '15000' };
    const lookup = { ...newLookup(Date.parse('2026-11-26T12:00:00Z')), status: 'resolved', placeStatus: 'present',
      resolvedAt: '2026-11-26T12:00:00Z', returnedVintage: { name: 'Census2020_Current', id: '4' } };
    await this.fixture.query(
      'INSERT INTO homes(id,search_id,source,source_url,canonical_url,address_line,city,state,zip,saved_by_user_id,' +
      'jurisdiction_state,state_fips,county_fips,county_name,county_subdivision_geoid,county_subdivision_name,' +
      'county_subdivision_lsadc,county_subdivision_funcstat,place_geoid,place_name,place_kind,' +
      'unified_school_district_geoid,unified_school_district_name,census_tract_geoid,census_tract_name,' +
      'jurisdiction_address_key,jurisdiction_lookup,summary) VALUES ' +
      '($1,$2,\'other\',$3,$3,$4,$5,$6,$7,$8,\'PA\',\'42\',\'42003\',$4,\'4200361000\',\'Pittsburgh city\',' +
      '\'25\',\'F\',\'4261000\',\'Pittsburgh\',\'incorporated\',\'4219170\',\'Pittsburgh School District\',' +
      '\'42003020100\',\'Public Census tract\',$9,$10,\'PRIVATE_HOME_SUMMARY\')',
      [first,search,'https://example.invalid/PRIVATE_LISTING',address.addressLine,address.city,address.state,address.zip,actor,
        addressKey(address),JSON.stringify(lookup)]);
    // Schema-valid but unresolved geography must count as a gap, never use postal state.
    await this.fixture.query('INSERT INTO homes(search_id,source,source_url,canonical_url,address_line,state,saved_by_user_id) VALUES ($1,\'other\',$2,$2,$3,\'PA\',$4)',
      [search,'https://example.invalid/PRIVATE_UNRESOLVED','992 Private Unresolved Street',actor]);
    await this.fixture.query('INSERT INTO plans(id,search_id) VALUES ($1,$2)', ['33333333-3333-4333-8333-333333333333',search]);
    await this.fixture.query('INSERT INTO deals(plan_id,home_id,home_snapshot,status,effective_on) VALUES ($1,$2,$3,\'under_contract\',\'2026-11-01\')',
      ['33333333-3333-4333-8333-333333333333',first,JSON.stringify({ addressLine:'998 Private Snapshot Street',city:null,state:'PA',zip:null })]);
  };
  pg.Client.prototype.query = async function (statement, params) {
    audit.statements.push(statement);
    if (/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|pg_advisory)\b/i.test(statement)) throw Error('PRIVATE_REPORT_WRITE');
    if (/FROM homes/.test(statement)) {
      audit.settings = (await this.fixture.query("SELECT current_setting('transaction_read_only') read_only," +
        "current_setting('transaction_isolation') isolation,current_setting('lock_timeout') lock_wait," +
        "current_setting('statement_timeout') statement_wait")).rows[0];
    }
    return this.fixture.query(statement, params);
  };
  pg.Client.prototype.end = async function () {
    await this.fixture?.close();
    audit.closed = this.fixture?.closed === true;
  };
`;

function invoke(fixture: "empty" | "populated", databaseUrl: string | null = url) {
  const directory = mkdtempSync(join(tmpdir(), "realti-coverage-cli-"));
  directories.push(directory);
  const auditFile = join(directory, "audit.json");
  // A synthetic .env in the child's working directory must never provide consent
  // to connect or replace an explicitly supplied owner URL.
  writeFileSync(join(directory, ".env"), "DATABASE_URL=postgresql://PRIVATE_DOTENV_USER:PRIVATE_DOTENV_PASSWORD@dotenv.invalid/private\n");
  const result = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`,
    "--import", pathToFileURL(require.resolve("tsx")).href, cli, "--read-db"], {
    cwd: directory, encoding: "utf8", env: localNodeEnv({ ...process.env, NODE_ENV: "test", NODE_USE_SYSTEM_CA: undefined,
      DATABASE_URL: databaseUrl ?? undefined, FORCE_COLOR: undefined, NO_COLOR: undefined, COVERAGE_FIXTURE: fixture, COVERAGE_AUDIT_FILE: auditFile }),
  });
  expect(result.error).toBeUndefined();
  expect(existsSync(auditFile), result.stderr.slice(-4000)).toBe(true);
  return { ...result, audit: JSON.parse(readFileSync(auditFile, "utf8")) as Audit };
}

afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe("docs/specs/state-pa.md — actual owner CLI with disposable canonical SQL", () => {
  it("reports empty inventory as measured but incomplete without writes or real sockets", () => {
    const result = invoke("empty");
    expect(result.status, result.stderr + JSON.stringify(result.audit)).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({ schemaVersion: 1, measured: true, complete: false, readiness: "pending",
      counts: { savedHomes: 0, underContractDeals: 0, candidates: 0, resolved: 0, unresolved: 0 }, unresolved: [], tuples: [] });
    expect(result.audit).toMatchObject({ connected: true, closed: true,
      settings: { read_only: "on", isolation: "repeatable read", lock_wait: "2s", statement_wait: "30s" } });
    expect(result.audit.statements[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(result.audit.statements.at(-1)).toBe("COMMIT");
    expect(result.audit.statements.filter(statement => /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|pg_advisory)\b/i.test(statement))).toEqual([]);
  });

  it("projects real saved-home and active-Deal rows without addresses, household/resource identities or credentials", () => {
    const result = invoke("populated");
    expect(result.status, result.stderr + JSON.stringify(result.audit)).toBe(0);
    expect(result.stderr).toBe("");
    const report = JSON.parse(result.stdout);
    expect(report).toMatchObject({ measured: true, complete: false, readiness: "pending",
      counts: { savedHomes: 2, underContractDeals: 1, candidates: 2, resolved: 1, unresolved: 1 },
      unresolved: [{ reason: "geography_unavailable", count: 1 }] });
    expect(report.tuples).toHaveLength(1);
    expect(report.tuples[0]).toMatchObject({ countyFips: "42003", countyName: null, countySubdivisionGeoid: "4200361000",
      countySubdivisionName: "Pittsburgh city", schoolDistrictGeoid: "4219170", schoolDistrictName: "Pittsburgh School District",
      tractGeoid: "42003020100", candidateCount: 1, gaps: [{ kind: "tax", askRole: "title", text: "Local rule not on file: ask your title company." }] });
    for (const value of [...privateValues, "992 Private Unresolved Street", "PRIVATE_LISTING", "PRIVATE_UNRESOLVED", "PRIVATE_DOTENV", "postgresql://"])
      expect(result.stdout + result.stderr).not.toContain(value);
    expect(result.stdout).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(result.audit).toMatchObject({ connected: true, closed: true, settings: { read_only: "on", isolation: "repeatable read" } });
    expect(result.audit.statements.at(-1)).toBe("COMMIT");
  });

  it("does not load a working-directory .env to authorize --read-db when DATABASE_URL is absent", () => {
    const result = invoke("empty", null);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("coverage_report_failed: explicit --read-db and DATABASE_URL required; use --help\n");
    expect(result.audit).toEqual({ connected: false, closed: false, statements: [], settings: null });
    expect(result.stdout + result.stderr).not.toMatch(/PRIVATE_|dotenv\.invalid|postgresql:/);
  });
});
