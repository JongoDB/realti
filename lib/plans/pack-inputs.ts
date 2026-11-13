import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { statePackReleases } from "../db/schema";
import { factDeclarationSchema, feeSchema, periodSchema, ruleSchema, statePackSchema, taxSchema } from "../state-rules/model";
import type { DomainTx } from "./commands";

const dayPeriod = periodSchema.options[0].shape;
const exemption = taxSchema.shape.exemptions.element.shape;
const county = statePackSchema.shape.countyTimeZones.element.shape;
// Reuse the exact boundary schemas for every selected part. Deliberately omit
// evidence, prose and calculations: intake only needs references and relevance.
const effectInputsSchema = z.object({
  kind: z.union([ruleSchema.shape.effect.options[0].shape.kind, dayPeriod.kind, feeSchema.shape.kind, taxSchema.shape.kind, ruleSchema.shape.effect.options[4].options[0].shape.kind]),
  anchor: dayPeriod.anchor.optional(), anchorChoice: dayPeriod.anchorChoice.optional(),
  offset: dayPeriod.offset.optional(), cutoff: dayPeriod.cutoff.optional(),
  amount: feeSchema.shape.amount.optional(), basis: taxSchema.shape.basis.optional(),
  effectiveDateEvent: taxSchema.shape.effectiveDateEvent.optional(), negotiatedBuyerBpsFact: taxSchema.shape.negotiatedBuyerBpsFact.optional(),
  exemptions: z.array(z.object({ exemptionId: exemption.exemptionId, appliesWhen: exemption.appliesWhen })).optional(),
});
export const intakeRuleSchema = z.object({
  ruleId: ruleSchema.shape.ruleId, version: ruleSchema.shape.version, scope: ruleSchema.shape.scope,
  effectiveAt: ruleSchema.shape.effectiveAt, effectiveFrom: ruleSchema.shape.effectiveFrom,
  appliesWhen: ruleSchema.shape.appliesWhen, effect: effectInputsSchema,
});
const zonesSchema = z.array(z.object({ countyFips: county.countyFips, zones: county.zones }));
export type IntakeRule = z.infer<typeof intakeRuleSchema>;
export type IntakePack = { release: number; facts: z.infer<typeof factDeclarationSchema>[]; rules: IntakeRule[]; countyTimeZones: z.infer<typeof zonesSchema> };
const factsProjection = sql<unknown>`${statePackReleases.pack}->'facts'`;
const zonesProjection = sql<unknown>`(select coalesce(jsonb_agg(jsonb_build_object('countyFips', c->'countyFips', 'zones', c->'zones')), '[]'::jsonb) from jsonb_array_elements(${statePackReleases.pack}->'countyTimeZones') c)`;
const rulesProjection = sql<unknown>`(select coalesce(jsonb_agg(jsonb_build_object(
  'ruleId', r->'ruleId', 'version', r->'version', 'scope', r->'scope',
  'effectiveAt', r->'effectiveAt', 'effectiveFrom', r->'effectiveFrom', 'appliesWhen', r->'appliesWhen',
  'effect', jsonb_strip_nulls(jsonb_build_object(
    'kind', r->'effect'->'kind', 'anchor', r->'effect'->'anchor', 'anchorChoice', r->'effect'->'anchorChoice',
    'offset', r->'effect'->'offset', 'cutoff', r->'effect'->'cutoff', 'amount', r->'effect'->'amount',
    'basis', r->'effect'->'basis', 'effectiveDateEvent', r->'effect'->'effectiveDateEvent', 'negotiatedBuyerBpsFact', r->'effect'->'negotiatedBuyerBpsFact',
    'exemptions', (select jsonb_agg(jsonb_build_object('exemptionId', e->'exemptionId', 'appliesWhen', e->'appliesWhen')) from jsonb_array_elements(r->'effect'->'exemptions') e)
  ))
)), '[]'::jsonb) from jsonb_array_elements(${statePackReleases.pack}->'rules') r)`;

export async function loadIntakePacks(db: Pick<DomainTx, "select">, state: string | null): Promise<IntakePack[]> {
  if (!state) return [];
  const rows = await db.select({ release: statePackReleases.release, facts: factsProjection, rules: rulesProjection, countyTimeZones: zonesProjection })
    .from(statePackReleases).where(eq(statePackReleases.state, state)).orderBy(desc(statePackReleases.release));
  return rows.map(row => ({ release: row.release, facts: z.array(factDeclarationSchema).parse(row.facts), rules: z.array(intakeRuleSchema).parse(row.rules), countyTimeZones: zonesSchema.parse(row.countyTimeZones) }));
}
export async function loadIntakeDeclarations(db: Pick<DomainTx, "select">, state: string | null) {
  if (!state) return [];
  const rows = await db.select({ facts: factsProjection }).from(statePackReleases).where(eq(statePackReleases.state, state)).orderBy(desc(statePackReleases.release));
  const definitions = new Map<string, z.infer<typeof factDeclarationSchema>>();
  for (const row of rows) for (const fact of z.array(factDeclarationSchema).parse(row.facts)) if (!definitions.has(fact.key)) definitions.set(fact.key, fact);
  return [...definitions.values()];
}

export async function loadIntakeConfirmationContext(db: Pick<DomainTx, "select">, state: string | null) {
  if (!state) return { facts: [], countyTimeZones: [] };
  const rows = await db.select({ facts: factsProjection, countyTimeZones: zonesProjection }).from(statePackReleases)
    .where(eq(statePackReleases.state, state)).orderBy(desc(statePackReleases.release));
  const definitions = new Map<string, z.infer<typeof factDeclarationSchema>>();
  for (const row of rows) for (const fact of z.array(factDeclarationSchema).parse(row.facts)) if (!definitions.has(fact.key)) definitions.set(fact.key, fact);
  return { facts: [...definitions.values()], countyTimeZones: rows[0] ? zonesSchema.parse(rows[0].countyTimeZones) : [] };
}
