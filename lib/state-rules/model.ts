import { createHash } from "node:crypto";
import { z } from "zod";

export const roles = ["agent", "attorney", "title", "lender", "inspector", "insurance"] as const;
export const topics = ["attorney_review", "option_due_diligence", "funding", "disclosure", "sale_prices", "property_regime", "buyer_agreement", "taxes", "periods"] as const;
export const topicPhases: Record<typeof topics[number], "pre_offer" | "under_contract" | "closing" | "post_close"> = {
  disclosure: "pre_offer", sale_prices: "pre_offer", property_regime: "pre_offer", buyer_agreement: "pre_offer",
  attorney_review: "under_contract", option_due_diligence: "under_contract", periods: "under_contract",
  funding: "closing", taxes: "closing",
};
export const readinessKeys = ["rules", "local_costs", "assistance", "enrichment", "mls", "comps", "legal", "buyer_agreement"] as const;
// Census state prefixes are national geography data, not applicability policy.
export const stateFips: Readonly<Record<string, string>> = Object.fromEntries(
  "AL:01 AK:02 AZ:04 AR:05 CA:06 CO:08 CT:09 DE:10 DC:11 FL:12 GA:13 HI:15 ID:16 IL:17 IN:18 IA:19 KS:20 KY:21 LA:22 ME:23 MD:24 MA:25 MI:26 MN:27 MS:28 MO:29 MT:30 NE:31 NV:32 NH:33 NJ:34 NM:35 NY:36 NC:37 ND:38 OH:39 OK:40 OR:41 PA:42 RI:44 SC:45 SD:46 TN:47 TX:48 UT:49 VT:50 VA:51 WA:53 WV:54 WI:55 WY:56".split(" ").map(pair => pair.split(":")),
);
const id = z.string().regex(/^[A-Za-z0-9._-]{1,200}$/);
const localId = "[A-Za-z][A-Za-z0-9_]{0,79}";
const factKey = z.string().max(200).regex(new RegExp(`^(terms|events|money|taxAttestations)\\.${localId}$`));
const signedInteger = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const integer = signedInteger.min(0);
const version = z.number().int().min(1).max(2_147_483_647);
export const dateSchema = z.iso.date();
export const instantSchema = z.iso.datetime({ precision: undefined });
export const zoneSchema = z.string().refine(value => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Invalid IANA time zone");
const state = z.string().refine(value => Object.hasOwn(stateFips, value), "Unknown USPS state");
const plain = (max: number) => z.string().min(1).max(max).refine(value => !/<[^>]*>|\{\{|\$\{/.test(value), "Plain text required");
const coverageLabelSchema = plain(80).refine(value => value === value.trim() && !/[\p{Cc}\p{Cf}<>]/u.test(value), "Unpadded plain text required");
export const coverageCausesSchema = z.array(coverageLabelSchema).min(1).max(16).refine(values =>
  values.every((value, index) => index === 0 || values[index - 1] < value), "Unique, sorted coverage causes required");
export const localTopicLabel = (entry: { topic: string; label?: string }): string => entry.label ?? `Local ${entry.topic.replaceAll("_", " ")}`;
const declarationBase = { key: factKey, label: plain(200), askRole: z.enum(roles) };
export const factDeclarationSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...declarationBase, type: z.literal("boolean") }),
  z.strictObject({ ...declarationBase, type: z.literal("integer"), min: signedInteger, max: signedInteger }),
  z.strictObject({ ...declarationBase, type: z.literal("enum"), values: z.array(z.string().min(1).max(200)).min(1) }),
  z.strictObject({ ...declarationBase, type: z.literal("text"), maxLength: z.number().int().min(1).max(200) }),
  z.strictObject({ ...declarationBase, type: z.literal("event"), countsFromKey: z.string().regex(/^[A-Za-z0-9_]{1,200}$/) }),
  z.strictObject({ ...declarationBase, type: z.literal("money"), min: integer, max: integer }),
]);
export type FactDeclaration = z.infer<typeof factDeclarationSchema>;
export const eventSchema = z.strictObject({ on: dateSchema, at: instantSchema.nullable(), zone: zoneSchema.nullable() }).superRefine((event, ctx) => {
  if (event.at && event.zone) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: event.zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(event.at));
    if (parts !== event.on) ctx.addIssue({ code: "custom", message: "Instant does not match the confirmed local date" });
  }
});
export type EventValue = z.infer<typeof eventSchema>;
export const factValueSchema = z.strictObject({ value: z.unknown(), provenance: z.enum(["household_confirmed", "census", "document_confirmed", "professional_confirmed"]), asOf: instantSchema });
export type FactValue = z.infer<typeof factValueSchema>;
export type Facts = Record<string, FactValue | null | undefined>;
export type Literal = string | number | boolean;
export type Condition = { all: Condition[] } | { any: Condition[] } | { not: Condition } | { eq: [string, Literal] } | { in: [string, Literal[]] } | { gte: [string, number] } | { lte: [string, number] } | { before: [string, string] } | { after: [string, string] };
const literal = z.union([z.string(), z.number().finite(), z.boolean()]);
const recursiveCondition: z.ZodType<Condition> = z.lazy(() => z.union([
  z.strictObject({ all: z.array(recursiveCondition) }), z.strictObject({ any: z.array(recursiveCondition).min(1) }), z.strictObject({ not: recursiveCondition }),
  z.strictObject({ eq: z.tuple([z.string(), literal]) }), z.strictObject({ in: z.tuple([z.string(), z.array(literal).min(1)]) }),
  z.strictObject({ gte: z.tuple([z.string(), z.number().finite()]) }), z.strictObject({ lte: z.tuple([z.string(), z.number().finite()]) }),
  z.strictObject({ before: z.tuple([z.string(), z.string()]) }), z.strictObject({ after: z.tuple([z.string(), z.string()]) }),
]));
// Bound traversal before recursive parsing, including adversarial inputs.
export const conditionSchema = z.unknown().superRefine((raw, ctx) => {
  let nodes = 0;
  const walk = (node: unknown, depth: number): boolean => {
    if (++nodes > 100 || depth > 10) return false;
    if (typeof node !== "object" || node === null) return true;
    const object = node as Record<string, unknown>;
    if ("not" in object && !walk(object.not, depth + 1)) return false;
    for (const key of ["all", "any"]) if (Array.isArray(object[key])) for (const child of object[key]) if (!walk(child, depth + 1)) return false;
    return true;
  };
  if (!walk(raw, 1)) ctx.addIssue({ code: "custom", message: "Condition exceeds 100 nodes or depth 10" });
}).pipe(recursiveCondition);
export const scopeSchema = z.strictObject({ state, countyFips: z.string().regex(/^\d{5}$/).optional(), countySubdivisionGeoid: z.string().regex(/^\d{10}$/).optional(), placeGeoid: z.string().regex(/^\d{7}$/).optional(), schoolDistrictGeoid: z.string().regex(/^\d{7}$/).optional(), elementarySchoolDistrictGeoid: z.string().regex(/^\d{7}$/).optional(), secondarySchoolDistrictGeoid: z.string().regex(/^\d{7}$/).optional(), tractGeoid: z.string().regex(/^\d{11}$/).optional() }).superRefine((scope, ctx) => {
  for (const [key, value] of Object.entries(scope)) {
    if (key === "state") continue;
    if (!value.startsWith(stateFips[scope.state])) ctx.addIssue({ code: "custom", message: `Wrong state prefix: ${key}` });
    if (["countySubdivisionGeoid", "tractGeoid"].includes(key) && scope.countyFips && !value.startsWith(scope.countyFips)) ctx.addIssue({ code: "custom", message: `Wrong county prefix: ${key}` });
  }
});
export type Scope = z.infer<typeof scopeSchema>;
const citationSchema = z.strictObject({ sourceId: id, snapshotHash: z.string().regex(/^[a-f0-9]{64}$/), locator: z.strictObject({ section: plain(200), page: z.number().int().positive().nullable() }), quote: z.string().min(1).max(10000) });
const citations = z.array(citationSchema).min(1);
export type Citation = z.infer<typeof citationSchema>;
export const computedCommencementSchema = z.strictObject({
  approval: citationSchema,
  delay: citationSchema,
  days: z.number().int().min(1).max(3660),
  countingRule: z.strictObject({ state, authority: citationSchema, mode: z.literal("calendar_exclude_first_include_last") }),
}).superRefine((form, ctx) => {
  if (form.approval.sourceId !== form.delay.sourceId || form.approval.snapshotHash !== form.delay.snapshotHash)
    ctx.addIssue({ code: "custom", path: ["delay"], message: "Approval and delay must cite the same source snapshot" });
});
const calendarFields = { calendarId: id.nullable(), calendarVersion: version.nullable(), roll: z.enum(["none", "next_business", "previous_business"]), cutoff: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/).nullable(), zone: z.literal("property") };
const eventKey = z.string().regex(new RegExp(`^events\\.${localId}$`));
const termKey = z.string().regex(new RegExp(`^terms\\.${localId}$`));
const moneyKey = z.string().regex(new RegExp(`^money\\.${localId}$`));
const periodShape = z.union([
  z.strictObject({ kind: z.literal("period"), anchor: eventKey, anchorChoice: z.strictObject({ operator: z.enum(["earliest", "latest"]), events: z.array(eventKey).min(2) }).nullable(), offset: z.strictObject({ days: z.union([z.number().int().min(0).max(3660), z.strictObject({ fact: termKey })]), direction: z.enum(["after", "before"]) }), count: z.enum(["calendar", "business"]), includeAnchor: z.boolean(), ...calendarFields }),
  z.strictObject({ kind: z.literal("period"), annual: z.strictObject({ month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) }).refine(({ month, day }) => day <= new Date(Date.UTC(2000, month, 0)).getUTCDate(), "Invalid annual date"), anchor: eventKey, firstOccurrence: z.literal("on_or_after"), ...calendarFields }),
]);
export const periodSchema = periodShape.superRefine((period, ctx) => {
  if ((period.calendarId === null) !== (period.calendarVersion === null) || ((period.roll !== "none" || ("count" in period && period.count === "business")) && !period.calendarId)) ctx.addIssue({ code: "custom", message: "Exact calendar ID/version required" });
});
export type Period = z.infer<typeof periodSchema>;
const splitSchema = z.strictObject({ buyerNumerator: integer, sellerNumerator: integer, denominator: integer.min(1), remainderTo: z.enum(["buyer", "seller"]) }).refine(split => BigInt(split.buyerNumerator) + BigInt(split.sellerNumerator) === BigInt(split.denominator), "Split must sum to one");
const liabilitySchema = z.strictObject({ split: splitSchema, overridableByAgreement: z.boolean(), citationIndex: integer });
const rateSchema = z.strictObject({ kind: z.literal("rate"), numerator: integer, denominator: integer.min(1) });
const fixedSchema = z.strictObject({ kind: z.literal("fixed"), cents: integer });
const formulaSchema = z.union([rateSchema, fixedSchema, z.strictObject({ kind: z.literal("perUnit"), unitCents: integer.min(1), chargeCents: integer, roundUnits: z.literal("up") }), z.strictObject({ kind: z.literal("brackets"), mode: z.enum(["marginal", "whole_base"]), bands: z.array(z.strictObject({ fromCents: integer, toCents: integer.nullable(), formula: z.union([fixedSchema, rateSchema]) })).min(1) }).superRefine(({ bands }, ctx) => {
  if (bands[0].fromCents !== 0 || bands.at(-1)!.toCents !== null) ctx.addIssue({ code: "custom", message: "Bands must cover the entire base" });
  bands.forEach((band, i) => { if ((band.toCents !== null && band.toCents <= band.fromCents) || (i > 0 && bands[i - 1].toCents !== band.fromCents)) ctx.addIssue({ code: "custom", message: "Bands must be sorted and contiguous" }); });
})]);
export const taxSchema = z.strictObject({ kind: z.literal("tax"), componentId: id, taxKind: z.enum(["transfer", "recordation", "excise"]), scope: scopeSchema, basis: z.strictObject({ fact: moneyKey, subtractCents: integer.optional(), capCents: integer.optional() }), effectiveDateEvent: eventKey, formula: formulaSchema, roundCents: z.enum(["half_up", "up", "down"]), liability: liabilitySchema.nullable(), customarySplit: splitSchema.nullable(), negotiatedBuyerBpsFact: termKey.nullable(), exemptions: z.array(z.strictObject({ exemptionId: z.string().regex(new RegExp(`^${localId}$`)), citations, appliesWhen: conditionSchema, adjustment: z.union([z.strictObject({ kind: z.literal("waive") }), z.strictObject({ kind: z.literal("reduceRate"), numerator: integer, denominator: integer.min(1) }), z.strictObject({ kind: z.literal("creditCents"), cents: integer })]), liabilityOverride: liabilitySchema.nullable() })), combination: z.strictObject({ groupId: id, mode: z.enum(["add", "replace"]), replacesComponentIds: z.array(id) }) }).superRefine((tax, ctx) => {
  if ((tax.combination.mode === "add" && tax.combination.replacesComponentIds.length) || (tax.combination.mode === "replace" && !tax.combination.replacesComponentIds.length) || tax.combination.replacesComponentIds.includes(tax.componentId)) ctx.addIssue({ code: "custom", message: "Invalid component replacement" });
  if (new Set(tax.exemptions.map(ex => ex.exemptionId)).size !== tax.exemptions.length) ctx.addIssue({ code: "custom", message: "Duplicate exemption" });
});
export type Tax = z.infer<typeof taxSchema>;
export const feeSchema = z.strictObject({ kind: z.literal("fee"), amount: z.union([z.strictObject({ fact: moneyKey }), z.strictObject({ fixedCents: integer })]), recipient: z.enum(["seller", "escrow", "other"]), refundable: z.enum(["no", "conditional", "unknown"]), creditedAtClosing: z.enum(["yes", "no", "conditional", "unknown"]), paymentPeriodRuleId: id.nullable() });
const factEffect = z.union([
  z.strictObject({ kind: z.literal("fact"), key: z.literal("funding_practice"), value: z.enum(["wet", "dry"]) }),
  z.strictObject({ kind: z.literal("fact"), key: z.literal("sale_price_publication"), value: z.enum(["available", "limited"]) }),
  z.strictObject({ kind: z.literal("fact"), key: z.literal("property_regime"), value: z.enum(["community", "other"]) }),
  z.strictObject({ kind: z.literal("fact"), key: z.literal("disclosure_regime"), value: z.enum(["disclosure", "disclaimer", "caveat_emptor"]) }),
]);
export const ruleSchema = z.strictObject({ ruleId: id, version, statement: plain(1000), reason: plain(2000), appliesWhen: conditionSchema, scope: scopeSchema, citations, effectiveFrom: dateSchema.nullable(), effectiveTo: dateSchema.nullable(), effectiveDateBasis: plain(2000), computedCommencement: computedCommencementSchema.optional(), effectiveAt: z.union([z.literal("as_of"), z.strictObject({ eventKey })]), lastVerifiedAt: instantSchema.nullable(), status: z.enum(["AI-drafted", "Confirmed", "needs-re-check", "retired"]), reviewer: z.strictObject({ userId: z.string().min(1), displayName: plain(200), confirmedAt: instantSchema, basis: plain(2000) }).nullable(), authorityKind: z.enum(["law", "regulation", "public_form", "custom", "explanation"]), topic: z.enum(topics), phase: z.enum(["pre_offer", "under_contract", "closing", "post_close"]), askRole: z.enum(roles), effect: z.union([z.strictObject({ kind: z.literal("task"), label: plain(200), requiredDocumentCode: id.nullable() }), periodSchema, feeSchema, taxSchema, factEffect]), replacesRuleIds: z.array(id) }).superRefine((rule, ctx) => {
  if (rule.effectiveFrom && rule.effectiveTo && rule.effectiveFrom >= rule.effectiveTo) ctx.addIssue({ code: "custom", message: "Invalid effective interval" });
  if (rule.effect.kind === "tax" && (rule.effectiveAt === "as_of" || rule.effectiveAt.eventKey !== rule.effect.effectiveDateEvent || canonicalJson(rule.scope) !== canonicalJson(rule.effect.scope))) ctx.addIssue({ code: "custom", message: "Tax scope and effective event must match envelope" });
  if (rule.computedCommencement) {
    const form = rule.computedCommencement;
    if (rule.effectiveFrom === null) ctx.addIssue({ code: "custom", path: ["effectiveFrom"], message: "Computed commencement requires an effective start" });
    if (form.countingRule.state !== rule.scope.state) ctx.addIssue({ code: "custom", path: ["computedCommencement", "countingRule", "state"], message: "Counting state must match rule state" });
    for (const pin of [form.approval, form.delay, form.countingRule.authority]) {
      if (!rule.citations.some(citation => canonicalJson(citation) === canonicalJson(pin)))
        ctx.addIssue({ code: "custom", path: ["computedCommencement"], message: "Computed commencement references must be ordinary rule citations" });
    }
  }
});
export type Rule = z.infer<typeof ruleSchema>;
export const calendarSchema = z.strictObject({ calendarId: id, version, weekendDays: z.array(z.number().int().min(0).max(6)).max(6), holidays: z.array(z.strictObject({ date: dateSchema, name: plain(200), observedFor: dateSchema.optional() })), coverageStart: dateSchema, coverageEnd: dateSchema, citations }).superRefine((cal, ctx) => {
  if (cal.coverageStart > cal.coverageEnd || cal.holidays.some(h => h.date < cal.coverageStart || h.date > cal.coverageEnd) || new Set(cal.weekendDays).size !== cal.weekendDays.length || new Set(cal.holidays.map(h => h.date)).size !== cal.holidays.length) ctx.addIssue({ code: "custom", message: "Invalid calendar coverage or duplicate dates/days" });
});
export type Calendar = z.infer<typeof calendarSchema>;
const sourceSchema = z.strictObject({ sourceId: id, url: z.url({ protocol: /^https$/ }), publisher: plain(200), rights: z.enum(["public_government", "permitted_public", "members_only", "unknown"]), permissionNotes: plain(2000), synthetic: z.boolean(), snapshots: z.array(z.strictObject({ text: z.string().min(1).max(1_000_000), hash: z.string().regex(/^[a-f0-9]{64}$/), retrievedAt: instantSchema, pages: z.array(z.number().int().positive()) })).min(1) });
export const localScopeFields = ["countyFips", "countySubdivisionGeoid", "placeGeoid", "schoolDistrictGeoid", "elementarySchoolDistrictGeoid", "secondarySchoolDistrictGeoid", "tractGeoid"] as const;
const coverageSchema = z.strictObject({ topics: z.array(z.strictObject({ topic: z.enum(topics), scope: scopeSchema, status: z.enum(["covered", "not_applicable"]), ruleIds: z.array(id), citations, reason: plain(2000), askRole: z.enum(roles) })), taxes: z.array(z.strictObject({ scope: scopeSchema, taxKind: z.enum(["transfer", "recordation", "excise"]), componentIds: z.array(id), zero: z.boolean(), citations, reason: plain(2000) })), localTopics: z.array(z.strictObject({ topic: z.enum(topics), scopeField: z.enum(localScopeFields), label: coverageLabelSchema.optional() })).optional() });
const readinessSchema = z.strictObject({ key: z.enum(readinessKeys), status: z.enum(["pending", "ready", "not-applicable"]), reason: plain(2000), source: z.url({ protocol: /^https$/ }).nullable(), reviewer: plain(200).nullable(), reviewedAt: instantSchema.nullable() });
const packShape = z.strictObject({ schemaVersion: z.literal(1), state, release: version, fixtureOnly: z.boolean(), facts: z.array(factDeclarationSchema), rules: z.array(ruleSchema), sources: z.array(sourceSchema), calendars: z.array(calendarSchema), countyTimeZones: z.array(z.strictObject({ countyFips: z.string().regex(/^\d{5}$/), zones: z.array(zoneSchema).min(1), citations })), coverage: coverageSchema, readiness: z.array(readinessSchema) });
export type StatePack = z.infer<typeof packShape>;
export const coverageCausesEnabled = (pack: Pick<StatePack, "coverage">): boolean => pack.coverage.localTopics?.some(entry => entry.label !== undefined) === true;
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
}
export function hashText(text: string) { return createHash("sha256").update(text.replace(/\r\n/g, "\n").normalize("NFC")).digest("hex"); }
export function ruleContentHash(rule: Rule) {
  const immutable = Object.fromEntries(Object.entries(rule).filter(([key]) => !["lastVerifiedAt", "status", "reviewer"].includes(key)));
  return createHash("sha256").update(canonicalJson(immutable)).digest("hex");
}
export function askRoleLabel(role: typeof roles[number]): string { return role === "title" ? "title company" : role; }
const nationalDescriptions: Record<string, { label: string; askRole: typeof roles[number] }> = {
  "home.state": { label: "property state", askRole: "title" },
  "home.countyFips": { label: "county", askRole: "title" },
  "home.countySubdivisionGeoid": { label: "county subdivision", askRole: "title" },
  "home.placeGeoid": { label: "property place", askRole: "title" },
  "home.schoolDistrictGeoid": { label: "unified school district", askRole: "title" },
  "home.elementarySchoolDistrictGeoid": { label: "elementary school district", askRole: "title" },
  "home.secondarySchoolDistrictGeoid": { label: "secondary school district", askRole: "title" },
  "home.tractGeoid": { label: "Census tract", askRole: "title" },
  "home.placeKind": { label: "place classification", askRole: "title" },
  "home.placeStatus": { label: "place resolution", askRole: "title" },
  "home.countySubdivisionLsadc": { label: "county subdivision classification", askRole: "title" },
  "home.countySubdivisionFuncstat": { label: "county subdivision government status", askRole: "title" },
  "home.propertyType": { label: "property type", askRole: "agent" },
  "home.units": { label: "number of units", askRole: "agent" },
  "home.timeZone": { label: "property time zone", askRole: "title" },
  "home.hoa": { label: "homeowners association", askRole: "agent" },
  "home.condo": { label: "condominium", askRole: "agent" },
  "home.well": { label: "private well", askRole: "inspector" },
  "home.septic": { label: "septic system", askRole: "inspector" },
  "household.financing": { label: "financing type", askRole: "lender" },
  "household.firstTimeBuyer": { label: "first-time buyer status", askRole: "lender" },
  "household.homeToSell": { label: "home to sell", askRole: "agent" },
  "household.primaryResidence": { label: "primary residence", askRole: "lender" },
  "household.marriedOrDomesticPartner": { label: "marriage or domestic partnership", askRole: "attorney" },
};
// National keys only. Transaction keys always come from the pack.
export const nationalFacts: Readonly<Record<string, { schema: z.ZodType; label: string; askRole: typeof roles[number]; numeric?: boolean }>> = Object.fromEntries([
  ["home.state", state], ...Object.entries(scopeSchema.shape).filter(([key]) => key !== "state").map(([key, schema]) => [`home.${key}`, schema instanceof z.ZodOptional ? schema.unwrap() : schema]),
  ...["home.placeKind", "home.countySubdivisionLsadc", "home.countySubdivisionFuncstat"].map(key => [key, z.string().min(1).max(200)]),
  ["home.placeStatus", z.enum(["present", "not_in_place", "unavailable"])],
  ["home.propertyType", z.enum(["single_family", "condo", "townhouse", "multi_family", "manufactured", "land", "other"])], ["home.units", z.number().int().min(1).max(100)], ["home.timeZone", zoneSchema],
  ...["home.hoa", "home.condo", "home.well", "home.septic", "household.firstTimeBuyer", "household.homeToSell", "household.primaryResidence", "household.marriedOrDomesticPartner"].map(key => [key, z.boolean()]),
  ["household.financing", z.enum(["cash", "conventional", "fha", "va", "usda", "other"])],
].map(([key, schema]) => [key as string, { schema: schema as z.ZodType, ...nationalDescriptions[key as string], numeric: key === "home.units" }]));
export function declarationValueSchema(declaration: FactDeclaration): z.ZodType {
  switch (declaration.type) {
    case "boolean": return z.boolean();
    case "integer": case "money": return z.number().int().min(declaration.min).max(declaration.max);
    case "enum": return z.string().refine(value => declaration.values.includes(value), "Undeclared enum value");
    case "text": return z.string().max(declaration.maxLength);
    case "event": return eventSchema;
  }
}
export function validateFacts(pack: Pick<StatePack, "facts">, facts: Facts): Facts {
  const declarations = new Map(pack.facts.map(declaration => [declaration.key, declaration]));
  for (const [key, raw] of Object.entries(facts)) {
    const declaration = declarations.get(key);
    const schema = declaration ? declarationValueSchema(declaration) : nationalFacts[key]?.schema;
    if (!schema) throw new Error(`Undeclared fact: ${key}`);
    if (raw == null) continue;
    const fact = factValueSchema.parse(raw);
    if (fact.value != null) schema.parse(fact.value);
    if (key.startsWith("taxAttestations.") && fact.value != null && fact.value !== "unknown" && fact.provenance !== "professional_confirmed") throw new Error(`Professional confirmation required: ${key}`);
  }
  if (facts["home.placeStatus"]?.value === "not_in_place" && facts["home.placeGeoid"]?.value != null) throw new Error("Inconsistent place membership");
  const homeState = facts["home.state"]?.value;
  if (typeof homeState === "string") for (const key of Object.keys(scopeSchema.shape).filter(key => key !== "state")) {
    const value = facts[`home.${key}`]?.value;
    if (typeof value === "string" && !value.startsWith(stateFips[homeState])) throw new Error(`Inconsistent geography: ${key}`);
    if (["tractGeoid", "countySubdivisionGeoid"].includes(key) && typeof value === "string" && typeof facts["home.countyFips"]?.value === "string" && !value.startsWith(facts["home.countyFips"]!.value as string)) throw new Error(`Inconsistent county: ${key}`);
  }
  return facts;
}
export function validateConditionFacts(condition: Condition, pack: Pick<StatePack, "facts">): string[] {
  const errors: string[] = [];
  const visit = (node: Condition) => {
    if ("all" in node) return node.all.forEach(visit);
    if ("any" in node) return node.any.forEach(visit);
    if ("not" in node) return visit(node.not);
    const [operator, args] = Object.entries(node)[0] as [string, [string, unknown]];
    const keys = operator === "before" || operator === "after" ? args as string[] : [args[0]];
    keys.forEach(key => {
      const declaration = pack.facts.find(fact => fact.key === key);
      const national = nationalFacts[key];
      if (!declaration && !national) { errors.push(`Undeclared fact: ${key}`); return; }
      if (["before", "after"].includes(operator)) { if (declaration?.type !== "event") errors.push(`Event required: ${key}`); return; }
      if (["gte", "lte"].includes(operator) && !(declaration && ["integer", "money"].includes(declaration.type)) && !national?.numeric) errors.push(`Numeric fact required: ${key}`);
      if (declaration?.type === "event") { errors.push(`Use before/after for event: ${key}`); return; }
      const values = operator === "in" ? args[1] as unknown[] : [args[1]];
      const schema = declaration ? declarationValueSchema(declaration) : national.schema;
      if (values.some(value => !schema.safeParse(value).success)) errors.push(`Type-invalid literal: ${key}`);
    });
  };
  visit(condition);
  return errors;
}
export const statePackSchema = packShape.superRefine((pack, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: "custom", message });
  if (new Set((pack.coverage.localTopics ?? []).map(localTopicLabel)).size > 13) error("At most 13 distinct local coverage labels are allowed");
  const unique = (keys: string[], label: string) => { if (new Set(keys).size !== keys.length) error(`Duplicate ${label}`); };
  unique(pack.sources.map(source => source.sourceId), "source");
  unique(pack.rules.map(rule => `${rule.ruleId}:${rule.version}`), "rule/version");
  unique(pack.calendars.map(cal => `${cal.calendarId}:${cal.version}`), "calendar/version");
  unique(pack.countyTimeZones.map(county => county.countyFips), "county zone");
  const declarations = new Map<string, FactDeclaration>();
  for (const declaration of pack.facts) {
    const previous = declarations.get(declaration.key);
    if (previous && canonicalJson(previous) !== canonicalJson(declaration)) error(`Conflicting declaration: ${declaration.key}`);
    declarations.set(declaration.key, declaration);
    const namespace = declaration.key.split(".")[0];
    if ((namespace === "events") !== (declaration.type === "event") || (namespace === "money") !== (declaration.type === "money") || (namespace === "terms" && !["boolean", "integer", "enum", "text"].includes(declaration.type))) error(`Wrong fact namespace: ${declaration.key}`);
    if ((declaration.type === "integer" || declaration.type === "money") && declaration.min > declaration.max) error(`Invalid bounds: ${declaration.key}`);
    if (declaration.type === "event" && declaration.key === "events.contractEffective" && declaration.countsFromKey !== "contract_effective") error("Contract effective mapping must be contract_effective");
    if (declaration.type === "enum") unique(declaration.values, "enum value");
    if (namespace === "taxAttestations" && (declaration.type !== "enum" || canonicalJson([...declaration.values].sort()) !== canonicalJson(["eligible", "ineligible", "unknown"]) || declaration.askRole !== "title")) error(`Invalid attestation: ${declaration.key}`);
  }
  const checkRef = (key: string, type: FactDeclaration["type"]) => { if (declarations.get(key)?.type !== type) error(`Expected declared ${type}: ${key}`); };
  const checkCitations = (items: Citation[]) => items.forEach(citation => {
    const source = pack.sources.find(source => source.sourceId === citation.sourceId);
    const snapshot = source?.snapshots.find(snapshot => snapshot.hash === citation.snapshotHash);
    if (!snapshot || !snapshot.text.includes(citation.quote) || (citation.locator.page !== null && !snapshot.pages.includes(citation.locator.page))) error(`Invalid citation: ${citation.sourceId}`);
    if (source && !["public_government", "permitted_public"].includes(source.rights)) error(`Unpermitted evidence: ${source.sourceId}`);
  });
  pack.sources.forEach(source => {
    if (!pack.fixtureOnly && source.synthetic) error("Synthetic evidence requires fixtureOnly");
    source.snapshots.forEach(snapshot => { if (hashText(snapshot.text) !== snapshot.hash) error(`Snapshot hash mismatch: ${source.sourceId}`); });
  });
  const selectors = new Map<string, string>();
  for (const rule of pack.rules) {
    if (rule.scope.state !== pack.state) error(`Rule state differs from pack: ${rule.ruleId}`);
    const selector = canonicalJson(rule.effectiveAt);
    if (selectors.has(rule.ruleId) && selectors.get(rule.ruleId) !== selector) error(`Stable ID changed effectiveAt: ${rule.ruleId}`);
    selectors.set(rule.ruleId, selector);
    if (rule.effectiveAt !== "as_of") checkRef(rule.effectiveAt.eventKey, "event");
    checkCitations(rule.citations);
    validateConditionFacts(rule.appliesWhen, pack).forEach(error);
    const effect = rule.effect;
    if (effect.kind === "period") {
      checkRef(effect.anchor, "event");
      if ("anchorChoice" in effect) effect.anchorChoice?.events.forEach(key => checkRef(key, "event"));
      if ("offset" in effect && typeof effect.offset.days !== "number") {
        checkRef(effect.offset.days.fact, "integer");
        const declaration = declarations.get(effect.offset.days.fact);
        if (declaration?.type === "integer" && (declaration.min < 0 || declaration.max > 3660)) error("Day counts must be bounded 0–3660");
      }
      if (effect.calendarId && !pack.calendars.some(calendar => calendar.calendarId === effect.calendarId && calendar.version === effect.calendarVersion)) error("Missing exact calendar version");
    }
    if (effect.kind === "fee") {
      if ("fact" in effect.amount) checkRef(effect.amount.fact, "money");
      if (effect.paymentPeriodRuleId && !pack.rules.some(rule => rule.ruleId === effect.paymentPeriodRuleId && rule.effect.kind === "period")) error("Missing payment period rule");
    }
    if (effect.kind === "tax") {
      checkRef(effect.basis.fact, "money"); checkRef(effect.effectiveDateEvent, "event");
      if (effect.negotiatedBuyerBpsFact) {
        checkRef(effect.negotiatedBuyerBpsFact, "integer");
        const declaration = declarations.get(effect.negotiatedBuyerBpsFact);
        if (declaration?.type === "integer" && (declaration.min !== 0 || declaration.max !== 10000)) error("Negotiated split must be bounded 0–10000");
      }
      if (effect.liability && effect.liability.citationIndex >= rule.citations.length) error("Liability citation index missing");
      effect.exemptions.forEach(exemption => {
        checkRef(`taxAttestations.${exemption.exemptionId}`, "enum");
        checkCitations(exemption.citations);
        validateConditionFacts(exemption.appliesWhen, pack).forEach(error);
        if (exemption.liabilityOverride && exemption.liabilityOverride.citationIndex >= exemption.citations.length) error("Exemption liability citation missing");
      });
    }
  }
  for (const declaration of declarations.values()) if (declaration.key.startsWith("taxAttestations.") && !pack.rules.some(rule => rule.effect.kind === "tax" && rule.effect.exemptions.some(exemption => declaration.key === `taxAttestations.${exemption.exemptionId}`))) error(`Attestation without exemption: ${declaration.key}`);
  pack.calendars.forEach(calendar => checkCitations(calendar.citations));
  pack.countyTimeZones.forEach(county => {
    if (!county.countyFips.startsWith(stateFips[pack.state])) error("County zone state mismatch");
    unique(county.zones, "county time zone"); checkCitations(county.citations);
  });
  unique(pack.coverage.topics.map(entry => `${entry.topic}:${canonicalJson(entry.scope)}`), "topic coverage");
  unique((pack.coverage.localTopics ?? []).map(entry => `${entry.topic}:${entry.scopeField}`), "local topic requirement");
  unique(pack.coverage.taxes.map(entry => `${entry.taxKind}:${canonicalJson(entry.scope)}`), "tax coverage");
  pack.coverage.topics.forEach(topic => {
    checkCitations(topic.citations);
    if (topic.scope.state !== pack.state || topic.ruleIds.some(id => !pack.rules.some(rule => rule.ruleId === id && rule.topic === topic.topic))) error("Invalid topic coverage reference");
    if (topic.status === "covered" && !topic.ruleIds.length) error("Covered topic needs rules");
  });
  pack.coverage.taxes.forEach(tax => {
    checkCitations(tax.citations);
    if (tax.scope.state !== pack.state || tax.zero === (tax.componentIds.length > 0) || tax.componentIds.some(id => !pack.rules.some(rule => rule.effect.kind === "tax" && rule.effect.componentId === id && rule.effect.taxKind === tax.taxKind && canonicalJson(rule.scope) === canonicalJson(tax.scope)))) error("Invalid tax coverage reference");
  });
  unique(pack.readiness.map(item => item.key), "readiness item");
  if (pack.readiness.length !== readinessKeys.length) error("All eight readiness evidence entries required");
  pack.readiness.forEach(item => {
    if (item.status !== "pending" && (!item.source || !item.reviewer || !item.reviewedAt)) error("Reviewed readiness evidence required");
    if (item.status === "not-applicable" && item.key !== "enrichment") error("Only enrichment may be not-applicable");
    if (pack.fixtureOnly && item.status !== "pending") error("Fixture readiness must remain closed");
  });
  if (pack.fixtureOnly && pack.rules.some(rule => rule.status !== "AI-drafted" || rule.reviewer !== null || rule.lastVerifiedAt !== null)) error("Fixture rules must remain unverified AI-drafted");
});
// Shared-database callers must use this boundary; parsing a fixture does not grant import permission.
export function assertImportablePack(pack: StatePack): void {
  if (pack.fixtureOnly || pack.sources.some(source => source.synthetic)) throw new Error("Fixture-only/synthetic packs cannot be imported as real packs");
}
