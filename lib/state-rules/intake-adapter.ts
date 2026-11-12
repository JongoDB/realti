import type { homes, PlanFacts } from "../db/schema";
import { addressKey, currentJurisdictions } from "../jurisdictions/model";
import { coreHousehold, readIntake, rulesEnvelope, type IntakeFact } from "../plans/model";
import { validateFacts, type Facts, type StatePack } from "./model";

// No listing values, postal city, Plan-wide well/septic, or combined HOA flag
// establish a national home fact. The current address is part of its identity.
export function toRulesFacts(plan: PlanFacts, home: typeof homes.$inferSelect | null, declarations: Pick<StatePack, "facts"> = { facts: [] }): Facts {
  const intake = readIntake(plan);
  const facts: Facts = {};
  function put(key: string, raw: IntakeFact) {
    if (raw.provenance === "census" || raw.provenance === "document_confirmed") return;
    if (raw.provenance === "professional_confirmed" && !raw.professionalConfirmation) return;
    const fact = rulesEnvelope(raw);
    try { validateFacts(declarations, { [key]: fact }); facts[key] = fact; }
    catch { /* Legacy or mismatched evidence stays unknown. */ }
  }
  for (const [key, fact] of Object.entries(intake.household)) {
    if (!key.startsWith("household.")) continue;
    const core = Object.entries(coreHousehold).find(([, national]) => national === key)?.[0] as keyof typeof coreHousehold | undefined;
    if (core && plan[core] !== fact.value) continue;
    put(key, fact);
  }
  if (!home) return facts;
  const answers = intake.homes[home.id]?.[addressKey(home)] ?? {};
  for (const [key, fact] of Object.entries(answers)) if (["home.hoa", "home.condo", "home.well", "home.septic", "home.propertyType", "home.units", "home.timeZone"].includes(key) || declarations.facts.some(d => d.key === key)) put(key, fact);
  const geo = currentJurisdictions(home);
  const asOf = geo.lookup?.resolvedAt;
  if (asOf && ["resolved", "partial"].includes(geo.lookup!.status)) {
    const mapping = {
      state: "jurisdictionState", countyFips: "countyFips", countySubdivisionGeoid: "countySubdivisionGeoid",
      placeGeoid: "placeGeoid", schoolDistrictGeoid: "unifiedSchoolDistrictGeoid", tractGeoid: "censusTractGeoid",
      placeKind: "placeKind", countySubdivisionLsadc: "countySubdivisionLsadc", countySubdivisionFuncstat: "countySubdivisionFuncstat",
      elementarySchoolDistrictGeoid: "elementarySchoolDistrictGeoid", secondarySchoolDistrictGeoid: "secondarySchoolDistrictGeoid",
    } as const;
    for (const [key, column] of Object.entries(mapping)) if (geo[column] !== null) facts[`home.${key}`] = { value: geo[column], provenance: "census", asOf };
    facts["home.placeStatus"] = { value: geo.lookup!.placeStatus, provenance: "census", asOf };
  }
  return facts;
}
