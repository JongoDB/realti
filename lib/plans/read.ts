import { and, eq } from "drizzle-orm";
import { requireMember } from "../authz";
import { getDb } from "../db/client";
import { homes, memberships, plans, user } from "../db/schema";
import { uuidPattern } from "../deals/context";
import { planCopy } from "../copy/plan";
import { addressKey, currentJurisdictions } from "../jurisdictions/model";
import { personName } from "../names";
import { selectRuleVersion } from "../state-rules/selection";
import { loadIntakePacks, type IntakePack, type IntakeRule } from "./pack-inputs";
import { propertyZone } from "../state-rules/periods";
import { evaluateCondition, evaluateScope } from "../state-rules/conditions";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { askRoleLabel, nationalFacts, type FactDeclaration, type Facts } from "../state-rules/model";
import { confirmationMaxOn } from "./confirmation-date";
import { coreHousehold, readIntake, type IntakeFact } from "./model";

export type Field = { key: string; label: string; askRole: FactDeclaration["askRole"]; type: FactDeclaration["type"]; values?: string[]; min?: number; max?: number; maxLength?: number };
const baseKeys = ["household.financing", "household.firstTimeBuyer", "household.homeToSell", "household.primaryResidence"];
const homeKeys = ["home.hoa", "home.condo", "home.well", "home.septic"];
function nationalField(key: string): Field {
  return { key, label: nationalFacts[key].label, askRole: nationalFacts[key].askRole,
    type: key === "household.financing" || key === "home.propertyType" ? "enum" : key === "home.units" ? "integer" : key === "home.timeZone" ? "text" : "boolean",
    ...(key === "household.financing" ? { values: ["cash", "conventional", "fha", "va", "usda", "other"] } : {}),
    ...(key === "home.propertyType" ? { values: ["single_family", "condo", "townhouse", "multi_family", "manufactured", "land", "other"] } : {}),
    ...(key === "home.units" ? { min: 1, max: 100 } : {}),
  };
}
// Use RULES' missing keys; inspect effect references as typed data, never prose.
export function relevantIntakeKeys(packs: IntakePack[], facts: Facts): Set<string> {
  const keys = new Set<string>();
  const definitions = new Map<string, FactDeclaration>();
  const versions = new Map<string, IntakeRule>();
  for (const pack of [...packs].sort((a, b) => a.release - b.release)) {
    for (const fact of pack.facts) definitions.set(fact.key, fact);
    for (const rule of pack.rules) versions.set(`${rule.ruleId}:${rule.version}`, rule);
  }
  const declarationPack = { facts: [...definitions.values()] };
  const groups = new Map<string, IntakeRule[]>();
  for (const rule of versions.values()) groups.set(rule.ruleId, [...groups.get(rule.ruleId) ?? [], rule]);
  const scan = (value: unknown) => {
    if (typeof value === "string" && definitions.has(value)) keys.add(value);
    else if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === "object") Object.values(value).forEach(scan);
  };
  for (const group of groups.values()) {
    const selection = selectRuleVersion(group, facts, new Date().toISOString().slice(0, 10));
    if (!selection) continue;
    const { reference, selected, date } = selection;
    if (date && !selected) continue;
    const rule = selected ?? reference;
    const scope = evaluateScope(rule.scope, facts);
    const condition = evaluateCondition(declarationPack, rule.appliesWhen, facts);
    if (scope.value === false || condition.value === false) continue;
    // With no runtime check, intake must not treat a known condition as a
    // checked operative rule. Match RULES' unknown-input branches only.
    if (date && scope.value === true && condition.value === true) continue;
    if (!date && reference.effectiveAt !== "as_of") keys.add(reference.effectiveAt.eventKey);
    for (const key of [...scope.missing, ...condition.missing]) keys.add(key);
    scan(rule.effect);
    if (rule.effect.kind === "period" && rule.effect.cutoff && !propertyZone(packs[0], facts)) keys.add("home.timeZone");
    if (rule.effect.kind === "tax") for (const exemption of rule.effect.exemptions ?? []) {
      if (evaluateCondition(declarationPack, exemption.appliesWhen, facts).value !== false) keys.add(`taxAttestations.${exemption.exemptionId}`);
    }
  }
  return keys;
}
export function intakeSource(fact: IntakeFact | undefined, name: string, askRole: FactDeclaration["askRole"], legacy = false) {
  if (!fact) return legacy ? planCopy.legacy : `Not on file · Ask your ${askRoleLabel(askRole)}`;
  if (fact.provenance === "professional_confirmed" && fact.professionalConfirmation) {
    return `Professional confirmation reported by ${name} · ${askRoleLabel(fact.professionalConfirmation.role)} · ${fact.professionalConfirmation.confirmedOn}`;
  }
  return `Entered by ${name} · As of ${fact.asOf.slice(0, 10)}`;
}

// Intake renders do not call ensurePlan, reconciliation, resolution or any writer.
export async function readIntakeView(actor: string | null, searchId: string, requestedHomeId?: string | null) {
  if (!uuidPattern.test(searchId) || (requestedHomeId != null && !uuidPattern.test(requestedHomeId))) return { ok: false as const, code: "not_found" as const };
  const access = await requireMember(actor, searchId);
  if (!access.ok) return access;
  if (access.role === "family") return { ok: false as const, code: "not_found" as const };
  if (access.role === "realtor") return { ok: true as const, household: false as const, basis: planCopy.basis };
  const db = getDb();
  const [plan] = await db.select().from(plans).where(eq(plans.searchId, searchId));
  const intake = readIntake(plan?.facts ?? {});
  const savedHomes = await db.select().from(homes).where(eq(homes.searchId, searchId));
  const selected = requestedHomeId === undefined ? intake.contextHomeId : requestedHomeId;
  const home = savedHomes.find(row => row.id === selected) ?? null;
  if (requestedHomeId && !home) return { ok: false as const, code: "not_found" as const };
  const geo = home ? currentJurisdictions(home) : null;
  const packs = await loadIntakePacks(db, geo?.jurisdictionState ?? null);
  const declared = new Map<string, FactDeclaration>();
  for (const pack of packs) for (const declaration of pack.facts) if (!declared.has(declaration.key)) declared.set(declaration.key, declaration);
  const facts = toRulesFacts(plan?.facts ?? {}, home, { facts: [...declared.values()] });
  const missing = relevantIntakeKeys(packs, facts);
  const key = home ? addressKey(home) : null;
  const raw = { ...intake.household, ...(home ? intake.homes[home.id]?.[key!] : {}) };
  for (const saved of Object.keys(raw)) if (!saved.startsWith("legacy.")) missing.add(saved);
  const fields: Field[] = [...baseKeys, ...(home ? homeKeys : [])].map(nationalField);
  for (const factKey of missing) {
    if (fields.some(f => f.key === factKey)) continue;
    if ((!home && !factKey.startsWith("household.")) || factKey.startsWith("legacy.")) continue;
    if (declared.has(factKey)) fields.push(declared.get(factKey)!);
    else if (["home.propertyType", "home.units", "home.timeZone", "household.marriedOrDomesticPartner"].includes(factKey)) fields.push(nationalField(factKey));
  }
  const members = await db.select({ id: user.id, name: user.name, email: user.email }).from(memberships).innerJoin(user, eq(user.id, memberships.userId)).where(and(eq(memberships.searchId, searchId)));
  const names = new Map(members.map(member => [member.id, personName(member)]));
  const values = Object.fromEntries(fields.map(field => [field.key, facts[field.key]?.value ?? null]));
  const sources = Object.fromEntries(fields.map(field => {
    const core = Object.entries(coreHousehold).find(([, national]) => national === field.key)?.[0] as keyof typeof coreHousehold | undefined;
    const oldHomeKey = field.key === "home.well" ? "well" : field.key === "home.septic" ? "septic" : ["home.hoa", "home.condo"].includes(field.key) ? "hoa_or_condo" : null;
    const legacy = facts[field.key] == null && ((!!core && plan?.facts[core] != null) || (!!oldHomeKey && plan?.facts[oldHomeKey] != null));
    const fact = facts[field.key] ? raw[field.key] : undefined;
    return [field.key, intakeSource(fact, fact?.recordedByUserId ? names.get(fact.recordedByUserId) ?? "Household member" : "Household member", field.askRole, legacy)];
  }));
  const sourceDates = Object.fromEntries(fields.map(field => {
    const fact = facts[field.key] ? raw[field.key] : undefined;
    return [field.key, fact?.professionalConfirmation?.confirmedOn ?? fact?.asOf ?? null];
  }));
  return { ok: true as const, household: true as const, confirmationMaxOn: confirmationMaxOn(new Date(), propertyZone(packs[0] ?? { countyTimeZones: [] }, facts)), sourceDates, revision: intake.revision, targetMoveOn: intake.targetMoveOn, fields, values, sources,
    home: home ? { id: home.id, addressKey: key!, address: home.addressLine ?? "Saved home", jurisdictions: geo! } : null,
    savedHomes: savedHomes.map(row => ({ id: row.id, address: row.addressLine ?? "Saved home" })),
  };
}
