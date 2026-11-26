import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { currentJurisdictions, type Address, type Facts as Geography, type Lookup } from "../../lib/jurisdictions/model";
import { canonicalJson, stateFips, type Citation, type Facts, type Scope, type StatePack } from "../../lib/state-rules/model";
import { localTopicGaps, mergeStatePacks, ruleUsable, type RuleCheck } from "../../lib/state-rules/evaluate";
import { evaluateScope } from "../../lib/state-rules/conditions";
import { componentMayApply, taxCoverageScopes } from "../../lib/state-rules/taxes";
import { selectRuleVersionAtDate } from "../../lib/state-rules/selection";
import { ruleCitations } from "../../lib/state-rules/review-evidence";

export type InventoryHome = Address & Geography & { id: string; searchId: string; jurisdictionAddressKey: string | null; jurisdictionLookup: Lookup | null };
export type InventoryDeal = { id: string; searchId: string; homeId: string | null; status: string };
export type SourceEvidence = { sourceId: string; snapshotHash: string; current: boolean; reason?: string };
export type CoverageSnapshot = { homes: InventoryHome[]; deals: InventoryDeal[]; packs: StatePack[]; checks: RuleCheck[]; sourceEvidence: SourceEvidence[] };
export type CoverageRepository = { readSnapshot(): Promise<CoverageSnapshot> };
type ReportGap = { kind: "tax" | "topic"; text: string; askRole: "title"; topic?: string };
type DistrictKind = "unified" | "elementary" | "secondary";
export type CoverageTuple = {
  state: string; countyFips: string; countyName: string | null;
  countySubdivisionGeoid: string; countySubdivisionName: string | null; countySubdivisionLsadc: string | null; countySubdivisionFuncstat: string | null;
  placeGeoid: string | null; placeName: string | null; placeKind: string | null; placeStatus: "present" | "not_in_place";
  tractGeoid: string; tractName: string | null; districtKind: DistrictKind; schoolDistrictGeoid: string; schoolDistrictName: string | null;
  unifiedSchoolDistrictGeoid: string | null; elementarySchoolDistrictGeoid: string | null; secondarySchoolDistrictGeoid: string | null;
  vintage: { name: string | null; id: string | null } | null; resolvedAt: string;
  candidateCount: number; gaps: ReportGap[]; taxes: TaxCoverage[];
};
type TaxCoverage = { scope: Scope; taxKind: "transfer" | "recordation" | "excise"; status: "cited_zero" | "cited_component" | "missing_coverage" | "evidence_unavailable" | "rule_unavailable" };
type UnresolvedReason = "active_deal_home_unavailable" | "geography_unavailable";
const localGap: ReportGap = { kind: "tax", askRole: "title", text: "Local rule not on file: ask your title company." };

// Labels are optional presentation metadata. Only Census-style descriptors are
// printed, and only alongside a validated identifier; unverifiable labels omit.
const nameFormats = {
  county: /(?:\b(?:county|parish|borough|municipality|census area|city|municipio|district|division|region|island)|^District of Columbia)$/i,
  subdivision: /\b(?:township|town|city|borough|village|plantation|district|precinct|municipality|division|reservation|unorganized territory|gore|grant|location|purchase|tract|county subdivision|CDP)(?: \d{1,4})?$/i,
  place: /\b(?:city|town|village|borough|municipality|CDP|comunidad|zona urbana|municipio|reservation|balance)(?:\))?$/i,
  school: /\b(?:school district|school system|public schools|schools|school department|supervisory union|school division)(?: (?:No\.?|Number) \d{1,4})?$/i,
  tract: /^Census Tract \d{1,6}(?:\.\d{1,2})?$/i,
  vintage: /^(?:Current_Current|(?:Census|ACS)\d{4}_(?:Current|Census\d{4}|ACS\d{4}))$/,
};
function publicName(value: string | null | undefined, privateValues: string[], format: RegExp): string | null {
  if (typeof value !== "string" || !value || value.length > 200) return null;
  const name = value.trim().normalize("NFC");
  if (!/^[\p{L}\p{M}\p{N} .,'’()&/\-]+$/u.test(name) && format !== nameFormats.vintage) return null;
  if (/[^\x20-\x7e]/.test(name) && format === nameFormats.vintage) return null;
  if (/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|\b[a-f0-9]{32}\b/i.test(name)) return null;
  if (/^(?:user|usr|u|household|home|search|deal|resource|member|plan|step|document|comment)[_:/-]/i.test(name)) return null;
  if ((format !== nameFormats.vintage && (name.match(/\d/g)?.length ?? 0) >= 7) || /^\d/.test(name) || !format.test(name)) return null;
  const folded = name.toLowerCase();
  return privateValues.some(value => value.length >= 4 && folded.includes(value.toLowerCase())) ? null : name;
}
function resolved(geo: ReturnType<typeof currentJurisdictions>): boolean {
  const prefix = geo.jurisdictionState && stateFips[geo.jurisdictionState];
  const match = (value: string | null, length: number) => !!prefix && typeof value === "string" && new RegExp(`^${prefix}\\d{${length - 2}}$`).test(value);
  const identifiers: Array<[string | null, number]> = [[geo.stateFips, 2], [geo.countyFips, 5], [geo.countySubdivisionGeoid, 10],
    [geo.placeGeoid, 7], [geo.censusTractGeoid, 11], [geo.unifiedSchoolDistrictGeoid, 7], [geo.elementarySchoolDistrictGeoid, 7], [geo.secondarySchoolDistrictGeoid, 7]];
  // A good alternative never masks a malformed populated sibling field.
  if (identifiers.some(([value, length]) => value != null && !match(value, length))) return false;
  const district = match(geo.unifiedSchoolDistrictGeoid, 7) || match(geo.elementarySchoolDistrictGeoid, 7) && match(geo.secondarySchoolDistrictGeoid, 7);
  return geo.stateFips === prefix && !!prefix && ["resolved", "partial"].includes(geo.lookup?.status ?? "") && !!geo.lookup?.resolvedAt && Number.isFinite(Date.parse(geo.lookup.resolvedAt))
    && match(geo.countyFips, 5) && match(geo.countySubdivisionGeoid, 10) && geo.countySubdivisionGeoid!.startsWith(geo.countyFips!)
    && match(geo.censusTractGeoid, 11) && geo.censusTractGeoid!.startsWith(geo.countyFips!) && district
    && (geo.lookup?.placeStatus === "not_in_place" && geo.placeGeoid === null || geo.lookup?.placeStatus === "present" && match(geo.placeGeoid, 7));
}

function evidenceCoverage(tuple: CoverageTuple, snapshot: CoverageSnapshot, packs: Map<string, StatePack>, asOf: string) {
  const pack = packs.get(tuple.state);
  if (!pack) return;
  const values: Record<string, string> = { state: tuple.state, countyFips: tuple.countyFips, countySubdivisionGeoid: tuple.countySubdivisionGeoid,
    placeStatus: tuple.placeStatus, tractGeoid: tuple.tractGeoid };
  if (tuple.placeGeoid) values.placeGeoid = tuple.placeGeoid;
  // Unified and split-school fields follow the same national fact names as CORE.
  if (tuple.unifiedSchoolDistrictGeoid) values.schoolDistrictGeoid = tuple.unifiedSchoolDistrictGeoid;
  if (tuple.elementarySchoolDistrictGeoid) values.elementarySchoolDistrictGeoid = tuple.elementarySchoolDistrictGeoid;
  if (tuple.secondarySchoolDistrictGeoid) values.secondarySchoolDistrictGeoid = tuple.secondarySchoolDistrictGeoid;
  const facts: Facts = Object.fromEntries(Object.entries(values).map(([key, value]) => [`home.${key}`, { value, provenance: "census", asOf }]));
  const current = (citations: Citation[]) => citations.length > 0 && citations.every(citation => snapshot.sourceEvidence.some(row => row.sourceId === citation.sourceId && row.snapshotHash === citation.snapshotHash && row.current));
  const groups = new Map<string, StatePack["rules"]>();
  for (const rule of pack.rules) groups.set(rule.ruleId, [...groups.get(rule.ruleId) ?? [], rule]);
  const selected = [...groups.values()].map(group => selectRuleVersionAtDate(group, asOf.slice(0, 10))).filter(rule => rule !== null);
  const usable = selected.filter(rule => rule.effectiveFrom !== null && rule.effectiveFrom <= asOf.slice(0, 10)
    && ruleUsable(rule, asOf.slice(0, 10), snapshot.checks) && current(ruleCitations(rule, pack)) && evaluateScope(rule.scope, facts).value === true);
  const scopes = taxCoverageScopes(pack.state, facts);
  tuple.taxes = (scopes ?? []).flatMap(scope => (["transfer", "recordation", "excise"] as const).map(taxKind => {
    const row = pack.coverage.taxes.find(row => row.taxKind === taxKind && canonicalJson(row.scope) === canonicalJson(scope));
    let status: TaxCoverage["status"] = "missing_coverage";
    if (row) {
      if (!current(row.citations)) status = "evidence_unavailable";
      else if (row.zero) status = "cited_zero";
      else status = row.componentIds.filter(id => componentMayApply(pack, id, facts)).every(id => usable.some(rule => rule.effect.kind === "tax" && rule.effect.componentId === id)) ? "cited_component" : "rule_unavailable";
    }
    return { scope, taxKind, status };
  }));
  tuple.gaps = [];
  // Same unknown-scope guard as taxCoverageGaps; inventory must not silently
  // ignore a potentially applicable coverage row requiring an unavailable key.
  const unknownScope = pack.coverage.taxes.some(row => evaluateScope(row.scope, facts).value === "unknown" && (row.zero || row.componentIds.some(id => componentMayApply(pack, id, facts))));
  if (!scopes || unknownScope || tuple.taxes.some(row => !["cited_zero", "cited_component"].includes(row.status))) tuple.gaps.push({ ...localGap });
  // Reuse 36c verbatim; no price, settlement event or household term is invented.
  const currentTopicPack = { ...pack, coverage: { ...pack.coverage, topics: pack.coverage.topics.filter(row => current(row.citations)) } };
  for (const gap of localTopicGaps(currentTopicPack, facts, usable)) tuple.gaps.push({ kind: "topic", askRole: "title", text: gap.text, ...(gap.topic ? { topic: gap.topic } : {}) });
}

export async function createCoverageReport(repository: CoverageRepository, options: { clock?: () => Date } = {}) {
  const asOf = (options.clock ?? (() => new Date()))().toISOString();
  const snapshot = await repository.readSnapshot();
  const { states: packs } = mergeStatePacks(snapshot.packs);
  const homes = new Map(snapshot.homes.map(home => [home.id, home]));
  const active = snapshot.deals.filter(deal => deal.status === "under_contract");
  const privateValues = [...snapshot.homes.flatMap(home => [home.id, home.searchId, home.addressLine ?? "", home.city ?? "", home.zip ?? ""]), ...snapshot.deals.flatMap(deal => [deal.id, deal.searchId, deal.homeId ?? ""])];
  const unresolvedCounts = new Map<UnresolvedReason, number>();
  const addUnresolved = (reason: UnresolvedReason) => unresolvedCounts.set(reason, (unresolvedCounts.get(reason) ?? 0) + 1);
  for (const deal of active) if (!deal.homeId || !homes.has(deal.homeId) || homes.get(deal.homeId)!.searchId !== deal.searchId) addUnresolved("active_deal_home_unavailable");
  const tuples = new Map<string, CoverageTuple>();
  let resolvedCandidates = 0;
  for (const home of homes.values()) {
    const geo = currentJurisdictions(home);
    if (!resolved(geo)) { addUnresolved("geography_unavailable"); continue; }
    resolvedCandidates++;
    const districts: Array<[DistrictKind, string, string | null]> = [];
    if (geo.unifiedSchoolDistrictGeoid) districts.push(["unified", geo.unifiedSchoolDistrictGeoid, geo.unifiedSchoolDistrictName]);
    if (geo.elementarySchoolDistrictGeoid) districts.push(["elementary", geo.elementarySchoolDistrictGeoid, geo.elementarySchoolDistrictName]);
    if (geo.secondarySchoolDistrictGeoid) districts.push(["secondary", geo.secondarySchoolDistrictGeoid, geo.secondarySchoolDistrictName]);
    for (const [districtKind, schoolDistrictGeoid, districtName] of districts) {
      const key = JSON.stringify([geo.countyFips, geo.countySubdivisionGeoid, geo.placeGeoid, geo.lookup!.placeStatus, geo.censusTractGeoid, districtKind, schoolDistrictGeoid]);
      const existing = tuples.get(key);
      const name = (value: string | null | undefined, format: RegExp) => publicName(value, privateValues, format);
      const tuple: CoverageTuple = { state: geo.jurisdictionState!, countyFips: geo.countyFips!, countyName: name(geo.countyName, nameFormats.county),
        countySubdivisionGeoid: geo.countySubdivisionGeoid!, countySubdivisionName: name(geo.countySubdivisionName, nameFormats.subdivision),
        countySubdivisionLsadc: /^\d{2}$/.test(geo.countySubdivisionLsadc ?? "") ? geo.countySubdivisionLsadc : null,
        countySubdivisionFuncstat: /^[A-Z]$/.test(geo.countySubdivisionFuncstat ?? "") ? geo.countySubdivisionFuncstat : null,
        placeGeoid: geo.placeGeoid, placeName: geo.placeGeoid ? name(geo.placeName, nameFormats.place) : null, placeKind: ["incorporated", "cdp"].includes(geo.placeKind ?? "") ? geo.placeKind : null,
        placeStatus: geo.lookup!.placeStatus as "present" | "not_in_place", tractGeoid: geo.censusTractGeoid!, tractName: name(geo.censusTractName, nameFormats.tract),
        districtKind, schoolDistrictGeoid, schoolDistrictName: name(districtName, nameFormats.school), unifiedSchoolDistrictGeoid: geo.unifiedSchoolDistrictGeoid,
        elementarySchoolDistrictGeoid: geo.elementarySchoolDistrictGeoid, secondarySchoolDistrictGeoid: geo.secondarySchoolDistrictGeoid,
        vintage: geo.lookup!.returnedVintage ? { name: (/^\d{1,10}$/.test(geo.lookup!.returnedVintage.id ?? "") ? name(geo.lookup!.returnedVintage.name, nameFormats.vintage) : null), id: /^\d{1,10}$/.test(geo.lookup!.returnedVintage.id ?? "") ? geo.lookup!.returnedVintage.id : null } : null,
        resolvedAt: new Date(geo.lookup!.resolvedAt!).toISOString(), candidateCount: 1, gaps: [{ ...localGap }], taxes: [] };
      // Evaluate every home's full context before deduplication: a shared
      // unified district must not erase different elementary/secondary scopes.
      evidenceCoverage(tuple, snapshot, packs, asOf);
      if (existing) {
        existing.candidateCount++;
        const rank: Record<TaxCoverage["status"], number> = { missing_coverage: 0, evidence_unavailable: 1, rule_unavailable: 2, cited_component: 3, cited_zero: 3 };
        for (const tax of tuple.taxes) {
          const prior = existing.taxes.find(row => row.taxKind === tax.taxKind && canonicalJson(row.scope) === canonicalJson(tax.scope));
          if (!prior) existing.taxes.push(tax); else if (rank[tax.status] < rank[prior.status]) prior.status = tax.status;
        }
        for (const gap of tuple.gaps) if (!existing.gaps.some(prior => canonicalJson(prior) === canonicalJson(gap))) existing.gaps.push(gap);
        for (const field of ["unifiedSchoolDistrictGeoid", "elementarySchoolDistrictGeoid", "secondarySchoolDistrictGeoid"] as const) {
          if (existing[field] !== tuple[field]) existing[field] = null;
        }
      } else tuples.set(key, tuple);
    }
  }
  const unresolved = [...unresolvedCounts].map(([reason, count]) => ({ reason, count })).sort((a, b) => a.reason.localeCompare(b.reason));
  const unresolvedCount = unresolved.reduce((sum, item) => sum + item.count, 0);
  return { schemaVersion: 1 as const, measured: true, asOf, readiness: "pending" as const, complete: tuples.size > 0 && unresolvedCount === 0 && [...tuples.values()].every(tuple => tuple.gaps.length === 0),
    counts: { savedHomes: homes.size, underContractDeals: active.length, candidates: resolvedCandidates + unresolvedCount, resolved: resolvedCandidates, unresolved: unresolvedCount },
    unresolved, tuples: [...tuples.values()].sort((a, b) => Number(b.taxes.length === 0 || b.taxes.some(row => row.status === "missing_coverage")) - Number(a.taxes.length === 0 || a.taxes.some(row => row.status === "missing_coverage")) || Number(b.gaps.length > 0) - Number(a.gaps.length > 0) || a.countySubdivisionGeoid.localeCompare(b.countySubdivisionGeoid) || a.schoolDistrictGeoid.localeCompare(b.schoolDistrictGeoid) || a.tractGeoid.localeCompare(b.tractGeoid)) };
}

// Usage: node --import tsx scripts/state-rules/coverage-report.ts [--read-db]
// No dotenv. A configured URL alone never opens a connection. The owner runs
// --read-db against the real inventory; agents use disposable local fixtures.
export async function coverageReportCli(args: string[], env: NodeJS.ProcessEnv = process.env) {
  if (args.length === 1 && args[0] === "--help") {
    console.log("Usage: node --import tsx scripts/state-rules/coverage-report.ts [--read-db]\nDefault: offline, not measured. --read-db requires an explicit DATABASE_URL and uses a read-only snapshot. Readiness remains pending.");
    return;
  }
  if (args.length === 0) {
    console.log(JSON.stringify({ schemaVersion: 1, measured: false, complete: false, readiness: "pending", reason: "not_measured" }));
    return;
  }
  if (args.length !== 1 || args[0] !== "--read-db" || !env.DATABASE_URL?.trim()) {
    console.error("coverage_report_failed: explicit --read-db and DATABASE_URL required; use --help"); process.exitCode = 1; return;
  }
  try {
    const { Client } = await import("pg");
    const { readCoverageSnapshot } = await import("./coverage-repository");
    const client = new Client({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 3000, application_name: "realti-rlt42-owner-coverage-report" });
    try {
      await client.connect();
      const now = new Date();
      const report = await createCoverageReport({ readSnapshot: () => readCoverageSnapshot(client, now) }, { clock: () => now });
      // Emit only after the complete snapshot and projection succeed.
      console.log(JSON.stringify(report));
    } finally { await client.end(); }
  } catch { console.error("coverage_report_failed: database_read_failed"); process.exitCode = 1; }
}

// Keep imports safe for the cost engine, fixture repositories and unit tests.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  void coverageReportCli(process.argv.slice(2)).catch(() => { console.error("coverage_report_failed: database_read_failed"); process.exitCode = 1; });
}
