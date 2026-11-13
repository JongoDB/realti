import { z } from "zod";
import { dateSchema, eventSchema, factValueSchema, instantSchema, periodSchema, validateFacts, zoneSchema, type Calendar, type EventValue, type Facts, type Period, type StatePack } from "./model";
import { compareEvents, factValue, missingQuestion } from "./conditions";

export const countingConventionSchema = z.strictObject({ schemaVersion: z.literal(1), period: periodSchema, inputs: z.record(z.string(), factValueSchema), propertyZone: zoneSchema.nullable(), computedUtc: instantSchema.nullable(), absoluteDate: z.strictObject({ on: dateSchema, provenance: z.enum(["household_confirmed", "document_confirmed", "professional_confirmed"]), asOf: instantSchema }).nullable() });
export type CountingConvention = z.infer<typeof countingConventionSchema>;
export type PeriodResult = { on: string | null; at: string | null; zone: string | null; anchorKey: string | null; missing: string[]; questions: string[]; convention: CountingConvention };
export type AbsoluteDate = NonNullable<CountingConvention["absoluteDate"]>;
const addDays = (on: string, days: number): string | null => {
  const result = new Date(Date.parse(`${on}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  return dateSchema.safeParse(result).success ? result : null;
};
const covered = (calendar: Calendar, on: string) => on >= calendar.coverageStart && on <= calendar.coverageEnd;
const business = (calendar: Calendar, on: string) => !calendar.weekendDays.includes(new Date(`${on}T12:00:00Z`).getUTCDay()) && !calendar.holidays.some(holiday => holiday.date === on);

export function propertyZone(pack: { countyTimeZones: Pick<StatePack["countyTimeZones"][number], "countyFips" | "zones">[] }, facts: Facts): string | null {
  const county = factValue(facts, "home.countyFips");
  const row = pack.countyTimeZones.find(row => row.countyFips === county);
  const explicit = facts["home.timeZone"];
  if (!row) return null;
  if (row.zones.length === 1) return row.zones[0];
  if (explicit?.provenance === "professional_confirmed" && typeof explicit.value === "string" && row.zones.includes(explicit.value)) return zoneSchema.parse(explicit.value);
  return null;
}
// Resolve by testing actual zone offsets around the local date. Gaps and folds
// produce zero/two matches and stay unknown, rather than choosing an instant.
function cutoffInstant(on: string, cutoff: string, zone: string): string | null {
  const local = Date.parse(`${on}T${cutoff}Z`);
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const localParts = (at: number) => {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(at)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  };
  const offsets = new Set<number>();
  for (const hours of [-36, 0, 36]) {
    const sample = local + hours * 3600000;
    offsets.add(Date.parse(`${localParts(sample)}Z`) - sample);
  }
  const candidates = [...offsets].map(offset => local - offset).filter(at => localParts(at) === `${on}T${cutoff}`);
  return candidates.length === 1 ? new Date(candidates[0]).toISOString() : null;
}
export function calculatePeriod(pack: StatePack, raw: Period, facts: Facts, absoluteDate: AbsoluteDate | null = null): PeriodResult {
  const period = periodSchema.parse(raw);
  const anchorKeysToValidate = [period.anchor, ...("anchorChoice" in period ? period.anchorChoice?.events ?? [] : [])];
  for (const key of anchorKeysToValidate) if (!pack.facts.some(fact => fact.key === key && fact.type === "event")) throw new Error(`Expected declared event: ${key}`);
  if ("offset" in period && typeof period.offset.days !== "number") {
    const key = period.offset.days.fact;
    const declaration = pack.facts.find(fact => fact.key === key);
    if (declaration?.type !== "integer" || declaration.min < 0 || declaration.max > 3660) throw new Error(`Expected declared day-count integer: ${key}`);
  }
  validateFacts(pack, facts);
  const zone = propertyZone(pack, facts);
  const keys = [period.anchor, ...("anchorChoice" in period ? period.anchorChoice?.events ?? [] : []), ...("offset" in period && typeof period.offset.days !== "number" ? [period.offset.days.fact] : [])];
  const inputs = Object.fromEntries([...new Set(keys)].flatMap(key => facts[key] ? [[key, facts[key]!]] : []));
  const convention = countingConventionSchema.parse({ schemaVersion: 1, period, inputs, propertyZone: zone, computedUtc: null, absoluteDate });
  let anchorKey: string | null = null;
  const gap = (missing: string[], question?: string): PeriodResult => ({ on: null, at: null, zone, anchorKey, missing, questions: question ? [question] : missing.map(key => missingQuestion(pack, key)), convention });
  if (absoluteDate) return { on: convention.absoluteDate!.on, at: null, zone, anchorKey, missing: [], questions: [], convention };
  const anchorKeys = "anchorChoice" in period && period.anchorChoice ? period.anchorChoice.events : [period.anchor];
  const missing = anchorKeys.filter(key => factValue(facts, key) === undefined);
  if (missing.length) return gap(missing);
  const events = anchorKeys.map(key => eventSchema.parse(factValue(facts, key)));
  let anchor = events[0];
  anchorKey = anchorKeys[0];
  if ("anchorChoice" in period && period.anchorChoice) {
    for (const [index, event] of events.entries()) {
      if (index === 0) continue;
      const comparison = compareEvents(event, anchor);
      if (comparison === "unknown") return gap(anchorKeys, "Not on file: confirm anchor precision with your agent.");
      if (comparison === (period.anchorChoice.operator === "earliest" ? -1 : 1)) { anchor = event; anchorKey = anchorKeys[index]; }
    }
  }
  const calendar = period.calendarId ? pack.calendars.find(calendar => calendar.calendarId === period.calendarId && calendar.version === period.calendarVersion) : undefined;
  if (period.calendarId && !calendar) return gap([], "Not on file: confirm the exact calendar version with your agent.");
  let on = anchor.on;
  if (calendar && !("annual" in period) && !covered(calendar, on)) return gap([], "Not on file: confirm calendar coverage with your agent.");
  if ("annual" in period) {
    const makeDate = (year: number) => `${String(year).padStart(4, "0")}-${String(period.annual.month).padStart(2, "0")}-${String(period.annual.day).padStart(2, "0")}`;
    let year = Number(anchor.on.slice(0, 4));
    on = makeDate(year);
    // February 29 has no occurrence in a non-leap year. Find the next actual date.
    while (!dateSchema.safeParse(on).success || on < anchor.on) {
      if (++year > 9999) return gap([], "Not on file: confirm a supported deadline date with your agent.");
      on = makeDate(year);
    }
  } else {
    const days = typeof period.offset.days === "number" ? period.offset.days : factValue(facts, period.offset.days.fact);
    if (days === undefined) return gap(typeof period.offset.days === "number" ? [] : [period.offset.days.fact]);
    if (typeof days !== "number" || !Number.isInteger(days) || days < 0 || days > 3660) throw new Error("Invalid day count");
    const direction = period.offset.direction === "after" ? 1 : -1;
    let remaining = days;
    if (remaining > 0 && period.includeAnchor && (period.count === "calendar" || business(calendar!, on))) remaining--;
    while (remaining > 0) {
      const next = addDays(on, direction);
      if (!next) return gap([], "Not on file: confirm a supported deadline date with your agent.");
      on = next;
      if (calendar && !covered(calendar, on)) return gap([], "Not on file: confirm calendar coverage with your agent.");
      if (period.count === "calendar" || business(calendar!, on)) remaining--;
    }
  }
  if (calendar && !covered(calendar, on)) return gap([], "Not on file: confirm calendar coverage with your agent.");
  if (period.roll !== "none") {
    while (!business(calendar!, on)) {
      const next = addDays(on, period.roll === "next_business" ? 1 : -1);
      if (!next) return gap([], "Not on file: confirm a supported deadline date with your agent.");
      on = next;
      if (!covered(calendar!, on)) return gap([], "Not on file: confirm calendar coverage with your agent.");
    }
  }
  if (period.cutoff && !zone) return gap(["home.timeZone"]);
  const at = period.cutoff ? cutoffInstant(on, period.cutoff, zone!) : null;
  if (period.cutoff && !at) return gap([], "Not on file: confirm the ambiguous or nonexistent local cutoff with your agent.");
  convention.computedUtc = at;
  return { on, at, zone, anchorKey, missing: [], questions: [], convention };
}
export function toCoreFields(pack: StatePack, period: Period, facts: Facts, absoluteDate: AbsoluteDate | null = null) {
  const result = calculatePeriod(pack, period, facts, absoluteDate);
  const anchor = factValue(facts, result.anchorKey ?? period.anchor) as EventValue | undefined;
  const declaration = pack.facts.find(fact => fact.key === (result.anchorKey ?? period.anchor));
  const days = "offset" in period ? typeof period.offset.days === "number" ? period.offset.days : factValue(facts, period.offset.days.fact) : null;
  const dayFields = "annual" in period || typeof days !== "number" || declaration?.type !== "event" ? { period_days: null, day_basis: null, counts_from_key: null } : { period_days: days, day_basis: period.count, counts_from_key: declaration.countsFromKey };
  return { due_on: result.on, ...dayFields, counts_from_on: anchor?.on ?? null, counting_convention: result.convention };
}
