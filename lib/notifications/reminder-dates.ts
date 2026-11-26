import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { homes } from "../db/schema";
import type { Context, Step } from "../deals/context";
import { currentJurisdictions } from "../jurisdictions/model";
import type { DomainTx } from "../plans/commands";
import { currentPlanHomeId } from "../plans/context-home";
import { generationEvidence } from "../plans/evidence";
import { toRulesFacts } from "../state-rules/intake-adapter";
import { dateSchema } from "../state-rules/model";
import { countingConventionSchema, propertyZone } from "../state-rules/periods";

export const REMINDER_LEADS = [0, 1, 3] as const;

export type ReminderDateContext = { zone: string | null; cutoff: Date | null; timed: boolean; missing: boolean };
export type ReminderTiming = { lead: 0 | 1 | 3; dueOn: string; zone: string | null; cutoff: Date | null; expiresAt: Date };

function civilFormatter(zone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}
function civilAt(formatter: Intl.DateTimeFormat, at: number) {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(at)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}
// Validate a local clock reading, never calculate a new deadline. A fold or gap
// has two or zero matching instants and stays missing even if one was saved.
function civilInstant(on: string, clock: string, zone: string): Date | null {
  const local = Date.parse(`${on}T${clock}Z`);
  if (!Number.isFinite(local)) return null;
  const formatter = civilFormatter(zone);
  const offsets = new Set<number>();
  for (const hours of [-36, 0, 36]) {
    const sample = local + hours * 3_600_000;
    offsets.add(Date.parse(`${civilAt(formatter, sample)}Z`) - sample);
  }
  const candidates = [...offsets].map(offset => local - offset).filter(at => civilAt(formatter, at) === `${on}T${clock}`);
  return candidates.length === 1 ? new Date(candidates[0]) : null;
}
function nextDate(on: string) {
  return new Date(Date.parse(`${on}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Read current homes and RULES evidence once per scope, then validate each saved cutoff. */
export async function readReminderDateContexts(tx: DomainTx, ctx: Context, steps: Step[]): Promise<Map<string, ReminderDateContext>> {
  if (!steps.length) return new Map();
  const currentHomeId = currentPlanHomeId(ctx);
  const homeIdFor = (step: Step) => ctx.deal && step.dealId === ctx.deal.id ? ctx.deal.homeId : currentHomeId;
  const homeIds = [...new Set(steps.map(homeIdFor).filter((id): id is string => id !== null))];
  const homeRows = homeIds.length
    ? await tx.select().from(homes).where(and(inArray(homes.id, homeIds), eq(homes.searchId, ctx.searchId)))
    : [];
  const states = [...new Set(homeRows.map(home => currentJurisdictions(home).jurisdictionState).filter((state): state is string => state !== null))];
  const evidenceByState = new Map<string, Awaited<ReturnType<typeof generationEvidence.load>>>();
  for (const state of states) evidenceByState.set(state, await generationEvidence.load(tx, state));
  const zones = new Map<string, string | null>();
  for (const home of homeRows) {
    const state = currentJurisdictions(home).jurisdictionState;
    const packs = (state ? evidenceByState.get(state)?.packs ?? [] : []).filter(pack => pack.state === state).sort((a, b) => a.release - b.release);
    const facts = [...new Map(packs.flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
    zones.set(home.id, propertyZone(packs.at(-1) ?? { countyTimeZones: [] }, toRulesFacts(ctx.plan.facts, home, { facts })));
  }
  return new Map(steps.map(step => {
    const homeId = homeIdFor(step);
    return [step.id, dateContext(step, homeId ? zones.get(homeId) ?? null : null)];
  }));
}

/** Read-only current property authority; independent of reminder lead or clock. */
export async function readReminderDateContext(tx: DomainTx, ctx: Context, step: Step): Promise<ReminderDateContext> {
  return (await readReminderDateContexts(tx, ctx, [step])).get(step.id)!;
}

function dateContext(step: Step, zone: string | null): ReminderDateContext {
  if (step.countingConvention === null) return { zone, cutoff: null, timed: false, missing: zone === null };
  const parsed = countingConventionSchema.safeParse(step.countingConvention);
  // Unreadable saved derivation cannot silently become a date-only deadline.
  if (!parsed.success) return { zone, cutoff: null, timed: true, missing: true };
  const saved = parsed.data;
  const timed = saved.period.cutoff !== null || saved.computedUtc !== null;
  if (!timed) return { zone, cutoff: null, timed: false, missing: zone === null };
  const missing: ReminderDateContext = { zone, cutoff: null, timed: true, missing: true };
  if (!zone || saved.propertyZone !== zone || !saved.period.cutoff || !saved.computedUtc || !dateSchema.safeParse(step.dueOn).success) return missing;
  const validated = civilInstant(step.dueOn!, saved.period.cutoff, zone);
  if (!validated || validated.getTime() !== Date.parse(saved.computedUtc)) return missing;
  return { zone, cutoff: new Date(saved.computedUtc), timed: true, missing: false };
}

/** Caller owns actionable status, date-confirmation evidence and recipients. */
export async function reminderTiming(tx: DomainTx, ctx: Context, step: Step, now: Date): Promise<ReminderTiming | null> {
  if (!dateSchema.safeParse(step.dueOn).success) return null;
  return reminderTimingFromContext(step.dueOn, await readReminderDateContext(tx, ctx, step), now);
}

/** Pure timing from server-validated context; enables one shared UI/worker read. */
export function reminderTimingFromContext(dueOn: string | null, context: ReminderDateContext, now: Date): ReminderTiming | null {
  if (dueOn === null || !dateSchema.safeParse(dueOn).success || !Number.isFinite(now.getTime())) return null;
  if (context.timed && (context.missing || !context.cutoff || now >= context.cutoff)) return null;
  if (!context.zone && now.getUTCHours() < 10) return null;
  const today = context.zone ? civilAt(civilFormatter(context.zone), now.getTime()).slice(0, 10) : now.toISOString().slice(0, 10);
  const days = (Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  const lead = REMINDER_LEADS.find(lead => lead === days);
  if (lead === undefined) return null;
  const tomorrow = nextDate(today);
  const midnight = context.zone ? civilInstant(tomorrow, "00:00:00", context.zone) : new Date(`${tomorrow}T00:00:00Z`);
  if (!midnight) return null;
  const expiresAt = context.cutoff && context.cutoff < midnight ? context.cutoff : midnight;
  if (now >= expiresAt) return null;
  return { lead, dueOn, zone: context.zone, cutoff: context.cutoff, expiresAt };
}
