import { and, eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { homes, propertyFactSources } from "../../lib/db/schema";
import { factsSchema, hasForbiddenKeys, propertyFactsDTOSchema, type PropertyFacts } from "../../lib/property-facts/model";
import { addressKey } from "../../lib/jurisdictions/model";
import { saveHome } from "../../lib/homes/commands";
import { resolveHome } from "../../lib/jurisdictions/resolve-home";
import { readHomeFacts } from "../../lib/property-facts/read";
import { ensureHomeFacts } from "../../lib/property-facts/resolve-home";
import { registeredSources } from "../../lib/property-facts/sources";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
import { opa, permits, violations, philadelphiaFetch, recordedOpa, recordedPermits, recordedViolations } from "./fixtures/philadelphia";
describe("docs/specs/property-facts.md — RLT-52 Philadelphia", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    await resetApp();
    actor = (await insertUser("philadelphia@example.com")).id;
    const search = await createSearch(actor, "Philadelphia");
    if (!search.ok) throw new Error(search.code);
    searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/philadelphia", facts: publicAddress });
    if (!home.ok) throw new Error(home.code);
    homeId = home.homeId;
    await resolveHome(actor, searchId, homeId, { fetchImpl: fixtureFetch(), now: () => NOW });
  });
  const sources = () => registeredSources().filter(source => source.id === "regrid" || ["pa.opa", "pa.permits", "pa.violations"].includes(source.id));
  const stored = async (id: string) => (await getDb().select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, id))))[0];
  async function dto(now = NOW) {
    const result = await readHomeFacts(actor, searchId, homeId, { now });
    if (!result.ok) throw new Error(result.code);
    return result.value;
  }
  const rows = async (now = NOW) => (await dto(now)).groups.flatMap(group => group.rows);
  async function load(fetchImpl: typeof fetch = philadelphiaFetch(), now = NOW) {
    await ensureHomeFacts(actor, searchId, homeId, { sources: sources(), fetchImpl, now: () => now });
  }
  async function situs(line: string, zip: string | null) {
    await getDb().update(homes).set({ addressLine: line, zip, jurisdictionAddressKey: addressKey({ ...publicAddress, addressLine: line, zip }) }).where(eq(homes.id, homeId));
  }
  it("OPA works with Regrid disabled and current L&I records retain provenance", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const q = new URL(String(input)).searchParams.get("q") ?? "";
      if (q.includes("FROM opa_properties_public ")) return Response.json(opa);
      if (q.includes("FROM permits ")) return Response.json(permits);
      if (q.includes("FROM violations ")) return Response.json(violations);
      throw new Error("unknown_philadelphia_fixture");
    });
    await ensureHomeFacts(actor, searchId, homeId, { sources: sources(), fetchImpl, now: () => NOW });
    expect(await stored("pa.opa")).toMatchObject({ status: "ready" });
    expect(await stored("regrid")).toMatchObject({ status: "disabled", facts: {} });
    const result = await readHomeFacts(actor, searchId, homeId, { now: NOW });
    if (!result.ok) throw new Error(result.code);
    const rows = result.value.groups.flatMap(group => group.rows);
    expect(rows.find(row => row.key === "pa.permits")).toMatchObject({ value: expect.stringContaining("P1"), source: { label: "Philadelphia L&I", url: "https://atlas.phila.gov/" }, asOf: "2026-01-02", checkedAt: new Date(NOW).toISOString() });
    expect(rows.find(row => row.key === "pa.violations")).toMatchObject({ value: expect.stringContaining("EXTERIOR STRUCTURE"), asOf: "2026-02-03", checkedAt: new Date(NOW).toISOString() });
    expect(rows.find(row => row.key === "parcel.id")).toMatchObject({ value: null, followUp: "Ask your county assessor or tax collector." });
  });
  it("uses current recorded fields/order, retains zero cents and keeps source dates separate", async () => {
    const fetchImpl = vi.fn(philadelphiaFetch(recordedOpa, recordedPermits, recordedViolations));
    await load(fetchImpl);
    const actual = await rows();
    expect(actual.find(row => row.label === "OPA market value")).toMatchObject({ value: "$136,808,700", asOf: null });
    expect(actual.find(row => row.label === "OPA taxable land")).toMatchObject({ value: "$0", asOf: "2026-04-29" });
    expect(actual.find(row => row.key === "pa.permits")).toMatchObject({ asOf: "2026-11-05", value: expect.stringContaining("MP-2026-005835") });
    expect(actual.find(row => row.key === "pa.violations")).toMatchObject({ asOf: "2021-04-27", value: expect.stringContaining("MEANS OF EGRESS ILLUMINATION") });
    const queries = fetchImpl.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("q"));
    expect(queries).toContain("SELECT permitnumber,permittype,permitissuedate,status,permitcompleteddate FROM permits WHERE opa_account_num='782273400' ORDER BY permitissuedate DESC NULLS LAST,permitnumber ASC LIMIT 21");
    expect(queries).toContain("SELECT casenumber,violationnumber,violationcode,violationcodetitle,violationdate,violationstatus,violationresolutiondate,casecreateddate,casestatus FROM violations WHERE opa_account_num='782273400' ORDER BY violationdate DESC NULLS LAST,violationnumber ASC LIMIT 21");
    for (const [, init] of fetchImpl.mock.calls) expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
    expect((await stored("pa.opa")).expiresAt).toEqual(new Date(NOW + 7 * 86400000));
    expect((await stored("pa.permits")).expiresAt).toEqual(new Date(NOW + 86400000));
  });
  it("reuses a ready current OPA account with leading zeros without another OPA request", async () => {
    await ensureHomeFacts(actor, searchId, homeId, { sources: sources().filter(s => s.id === "pa.opa"), fetchImpl: philadelphiaFetch({ rows: [{ ...opa.rows[0], year_built: "0" }] }), now: () => NOW });
    expect(await stored("pa.opa")).toMatchObject({ status: "ready", expiresAt: new Date(NOW + 7 * 86400000) });
    const fetchImpl = vi.fn(philadelphiaFetch());
    await load(fetchImpl);
    const queries = fetchImpl.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("q")!);
    expect(queries).toHaveLength(2);
    expect(queries.every(q => !q.includes("opa_properties_public") && q.includes("opa_account_num='001234567'"))).toBe(true);
  });
  it.each(["ready", "partial", "pending", "unavailable", "disabled", "wrong_input", "invalid_facts"])("cachedFacts only exposes validated ready current facts: %s", async variant => {
    const opaSource = sources().find(s => s.id === "pa.opa")!;
    await ensureHomeFacts(actor, searchId, homeId, { sources: [opaSource], fetchImpl: philadelphiaFetch(), now: () => NOW });
    const scope = and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, "pa.opa"));
    if (variant === "wrong_input") await getDb().update(propertyFactSources).set({ inputKey: "0".repeat(64) }).where(scope);
    else if (variant === "invalid_facts") await getDb().update(propertyFactSources).set({ facts: { opa_owner: "discard" } }).where(scope);
    else await getDb().update(propertyFactSources).set({ status: variant as "ready" | "partial" | "pending" | "unavailable" | "disabled", ...(variant === "pending" ? { leaseUntil: new Date(NOW + 10000) } : {}) }).where(scope);
    let cached: PropertyFacts | null = null;
    const probe = { ...sources().find(s => s.id === "pa.permits")!, load: async (_context: unknown, deps: import("../../lib/property-facts/model").SourceDependencies) => {
      cached = await deps.cachedFacts("pa.opa");
      return { status: "missing" as const, reason: "no_match" as const, facts: {} };
    } };
    // Prevent a stale OPA row becoming ready concurrently with the probe.
    const noMatch = { ...opaSource, load: async () => ({ status: "missing" as const, reason: "no_match" as const, facts: {} }) };
    await ensureHomeFacts(actor, searchId, homeId, { sources: [probe, noMatch], fetchImpl: philadelphiaFetch(), now: () => NOW });
    if (variant === "ready") expect(cached).toMatchObject({ "pa.opa": { provenance: { sourceRecordId: "001234567" } } });
    else expect(cached).toBeNull();
  });
  it.each([0, 20, 21])("shows %s L&I results without asserting clearance and bounds storage at 20", async count => {
    const p = { rows: Array.from({ length: count }, (_, i) => ({ ...permits.rows[0], permitnumber: `P${i}` })) };
    const v = { rows: Array.from({ length: count }, (_, i) => ({ ...violations.rows[0], violationnumber: `V${i}` })) };
    await load(philadelphiaFetch(opa, p, v));
    const actual = await rows();
    for (const key of ["pa.permits", "pa.violations"]) {
      const entries = actual.filter(row => row.key === key);
      expect(entries).toHaveLength(count ? Math.min(count, 20) : 1);
      expect(entries.every(row => row.note?.includes("This is not a clearance; confirm with L&I."))).toBe(true);
      expect(entries.some(row => row.note?.includes("More records at Philadelphia Atlas"))).toBe(count === 21);
      expect(JSON.stringify(await stored(key))).not.toContain(count === 21 ? `"number":"${key === "pa.permits" ? "P" : "V"}20"` : "impossible fixture value");
    }
    if (!count) {
      expect(actual.find(row => row.key === "pa.permits")?.value).toBe("No permits returned by L&I");
      expect(actual.find(row => row.key === "pa.violations")?.value).toBe("No violations returned by L&I");
    }
  });
  it.each([{ matches: [] }, { matches: [opa.rows[0], opa.rows[0]] }])("missing/ambiguous OPA is missing L&I, never an empty-record finding: $matches.length", async ({ matches }) => {
    await load(philadelphiaFetch({ rows: matches }));
    for (const id of ["pa.opa", "pa.permits", "pa.violations"]) {
      expect(await stored(id)).toMatchObject({ status: "missing", reason: matches.length ? "ambiguous" : "no_match", facts: {} });
      expect((await rows()).filter(row => row.key === id).every(row => row.value === null)).toBe(true);
    }
  });
  it("without a ZIP, Philadelphia is a local no-context gap", async () => {
    await situs(publicAddress.addressLine, null);
    const fetchImpl = vi.fn(philadelphiaFetch());
    await load(fetchImpl);
    for (const id of ["pa.opa", "pa.permits", "pa.violations"]) expect(await stored(id)).toMatchObject({ reason: "no_context", checkedAt: null });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("discards owner/contractor/narrative extras and keeps situs out of storage, DTO, rendering and logs", async () => {
    const hostile = { opa_owner: "private owner", contractor_name: "private contractor", workdescription: "private narrative", violationdescription: "private narrative", scopeofwork: "private scope" };
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await load(philadelphiaFetch({ rows: [{ ...opa.rows[0], ...hostile }] }, { rows: [{ ...permits.rows[0], ...hostile }] }, { rows: [{ ...violations.rows[0], ...hostile }] }));
      const records = await getDb().select().from(propertyFactSources).where(eq(propertyFactSources.homeId, homeId));
      for (const record of records) { expect(factsSchema.safeParse(record.facts).success).toBe(true); expect(hasForbiddenKeys(record.facts)).toBe(false); }
      const value = await dto();
      expect(propertyFactsDTOSchema.safeParse(value).success).toBe(true);
      const html = renderToStaticMarkup(createElement(PropertyFactsPanel, { value, searchId, homeId }));
      expect(html).toContain("EXTERIOR STRUCTURE");
      expect(JSON.stringify([records, value, html, log.mock.calls])).not.toMatch(/JOHN F KENNEDY|private owner|private contractor|private narrative|private scope|opa_owner|workdescription|violationdescription/i);
    } finally { log.mockRestore(); }
  });
  it("Regrid never loads or fetches even when enabled and a key is set", async () => {
    vi.stubEnv("REGRID_API_KEY", "synthetic-unused-key");
    const regrid = sources().find(s => s.id === "regrid")!;
    const fetchImpl = vi.fn<typeof fetch>(), loader = vi.fn(regrid.load);
    try {
      await ensureHomeFacts(actor, searchId, homeId, { sources: [{ ...regrid, enabled: true, load: loader }], fetchImpl, now: () => NOW });
      expect(await stored("regrid")).toMatchObject({ status: "disabled", facts: {}, checkedAt: null });
      expect(loader).not.toHaveBeenCalled(); expect(fetchImpl).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });
  it("a same-address refresh failure retains entries and their original provenance", async () => {
    await load();
    const before = (await rows()).filter(row => row.key === "pa.permits");
    const later = NOW + 8 * 86400000;
    await load(async () => { throw new Error("private address query"); }, later);
    expect((await rows(later)).find(row => row.key === "pa.permits")).toMatchObject({ value: before[0].value, asOf: before[0].asOf, checkedAt: before[0].checkedAt, state: "stale", note: expect.stringContaining("Update unavailable; showing previously checked data") });
    expect(JSON.stringify(await stored("pa.permits"))).not.toContain("private address query");
  });
  it.each([429, 503, 200])("L&I failure (%s) stays independent from OPA and uses the shared cooldown", async status => {
    const recorded = philadelphiaFetch();
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => new URL(String(input)).searchParams.get("q")?.includes("FROM permits ")
      ? status === 200 ? Response.json({ error: ["private query"] }) : new Response(null, { status, headers: { "Retry-After": "1800" } })
      : recorded(input, init));
    await load(fetchImpl);
    expect(await stored("pa.opa")).toMatchObject({ status: "ready" });
    expect(await stored("pa.violations")).toMatchObject({ status: "ready" });
    expect(await stored("pa.permits")).toMatchObject({ status: "unavailable", facts: {}, reason: status === 429 ? "rate_limit" : status === 503 ? "source_error" : "bad_response", retryAfter: new Date(NOW + (status === 429 ? 1800000 : 86400000)) });
    expect((await rows()).find(row => row.key === "pa.permits")).toMatchObject({ value: null, state: "unavailable" });
    const calls = fetchImpl.mock.calls.length;
    await load(fetchImpl, NOW + 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
  });
  it("old-address writes mask Philadelphia data immediately and refresh on the next lookup", async () => {
    await load();
    await getDb().update(homes).set({ addressLine: "1 Other Street" }).where(eq(homes.id, homeId));
    expect((await rows()).filter(row => row.key.startsWith("pa.")).every(row => row.value === null)).toBe(true);
    await situs("1 Other Street", "19107");
    const fetchImpl = vi.fn(philadelphiaFetch({ rows: [] }));
    await load(fetchImpl, NOW + 1000);
    expect(new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("q")).toContain("location='1 OTHER STREET'");
    expect(await stored("pa.permits")).toMatchObject({ status: "missing", reason: "no_match", facts: {} });
  });
  it("L&I fallback and record requests share the three-second source deadline", async () => {
    let time = NOW;
    const recorded = philadelphiaFetch();
    const fetchImpl: typeof fetch = async (input, init) => { time += 1600; return recorded(input, init); };
    await ensureHomeFacts(actor, searchId, homeId, { sources: sources().filter(s => s.id === "pa.permits"), fetchImpl, now: () => time });
    expect(await stored("pa.permits")).toMatchObject({ status: "unavailable", reason: "timeout", facts: {} });
  });
  it("L&I fallback and record requests share the one-MiB response budget", async () => {
    const padding = "x".repeat(600000);
    await ensureHomeFacts(actor, searchId, homeId, { sources: sources().filter(s => s.id === "pa.permits"), fetchImpl: philadelphiaFetch({ ...opa, ignored: padding }, { ...permits, ignored: padding }), now: () => NOW });
    expect(await stored("pa.permits")).toMatchObject({ status: "unavailable", reason: "bad_response", facts: {} });
  });
});
