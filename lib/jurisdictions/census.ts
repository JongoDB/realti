import "server-only";
import { emptyFacts, newLookup, normalizedAddress, sufficientAddress, type Address, type Facts, type Lookup } from "./model";

export const endpoint = "https://geocoding.geo.census.gov/geocoder/geographies/address";
export const layers = ["States", "Counties", "County Subdivisions", "Incorporated Places", "Census Designated Places", "Unified School Districts", "Secondary School Districts", "Elementary School Districts", "Census Tracts"] as const;
export type CensusOptions = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  // Backfill serializes and spaces every attempt, including retries.
  beforeAttempt?: () => Promise<boolean | void>;
};
export class LookupInterrupted extends Error {}
export class LookupCoolingDown extends Error { constructor(readonly retryAfter: string) { super("cooldown"); } }
export type CensusResult = { facts: Facts; lookup: Lookup };
const day = 24 * 60 * 60 * 1000;
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, max = 200): string | null => typeof value === "string" && value.trim().length > 0 && value.length <= max ? value : null;
const states: Record<string, string> = Object.fromEntries("01:AL 02:AK 04:AZ 05:AR 06:CA 08:CO 09:CT 10:DE 11:DC 12:FL 13:GA 15:HI 16:ID 17:IL 18:IN 19:IA 20:KS 21:KY 22:LA 23:ME 24:MD 25:MA 26:MI 27:MN 28:MS 29:MO 30:MT 31:NE 32:NV 33:NH 34:NJ 35:NM 36:NY 37:NC 38:ND 39:OH 40:OK 41:OR 42:PA 44:RI 45:SC 46:SD 47:TN 48:TX 49:UT 50:VT 51:VA 53:WA 54:WV 55:WI 56:WY".split(" ").map(pair => pair.split(":")));

function metadata(value: unknown, nameKey: string) {
  const record = object(value);
  if (!record) return null;
  const id = text(record.id) ?? (typeof record.id === "number" && Number.isInteger(record.id) ? String(record.id) : null);
  return { name: text(record[nameKey]), id };
}
export function parseCensus(body: unknown, lookup: Lookup, now: number): CensusResult {
  const facts: Facts = { ...emptyFacts };
  const result = object(object(body)?.result);
  const matches = result?.addressMatches;
  if (!Array.isArray(matches)) throw new Error("schema");
  const input = object(result?.input);
  lookup = { ...lookup, returnedBenchmark: metadata(input?.benchmark, "benchmarkName"), returnedVintage: metadata(input?.vintage, "vintageName") };
  if (matches.length !== 1) return { facts, lookup: { ...lookup, status: matches.length ? "ambiguous" : "no_match", retryAfter: new Date(now + day).toISOString() } };
  const coordinates = object(object(matches[0])?.coordinates);
  if (coordinates && typeof coordinates.y === "number" && Number.isFinite(coordinates.y) && Math.abs(coordinates.y) <= 90 && typeof coordinates.x === "number" && Number.isFinite(coordinates.x) && Math.abs(coordinates.x) <= 180) {
    facts.geocodeLatitude = coordinates.y;
    facts.geocodeLongitude = coordinates.x;
  }
  const geographies = object(object(matches[0])?.geographies);
  if (!geographies) throw new Error("schema");
  function unique(layer: string) {
    const rows = geographies![layer];
    return Array.isArray(rows) && rows.length === 1 ? object(rows[0]) : null;
  }
  const state = unique("States");
  if (state && typeof state.GEOID === "string" && /^[0-9]{2}$/.test(state.GEOID) && Object.hasOwn(states, state.GEOID) && typeof state.STUSAB === "string" && states[state.GEOID] === state.STUSAB) {
    facts.stateFips = state.GEOID;
    facts.jurisdictionState = state.STUSAB as string;
  }
  function geography(layer: string, length: number, county = false) {
    const row = unique(layer);
    if (!row || !facts.stateFips || typeof row.GEOID !== "string" || !new RegExp(`^[0-9]{${length}}$`).test(row.GEOID) || !row.GEOID.startsWith(facts.stateFips) || !text(row.NAME)) return null;
    if (county && facts.countyFips && !row.GEOID.startsWith(facts.countyFips)) return null;
    return { geoid: row.GEOID, name: row.NAME as string, row };
  }
  const county = geography("Counties", 5);
  if (county) { facts.countyFips = county.geoid; facts.countyName = county.name; }
  const subdivision = geography("County Subdivisions", 10, true);
  if (subdivision) {
    facts.countySubdivisionGeoid = subdivision.geoid; facts.countySubdivisionName = subdivision.name;
    facts.countySubdivisionLsadc = typeof subdivision.row.LSADC === "string" && /^[0-9]{2}$/.test(subdivision.row.LSADC) ? subdivision.row.LSADC : null;
    facts.countySubdivisionFuncstat = typeof subdivision.row.FUNCSTAT === "string" && /^[A-Z]$/.test(subdivision.row.FUNCSTAT) ? subdivision.row.FUNCSTAT : null;
  }
  const incorporated = geography("Incorporated Places", 7);
  const cdp = geography("Census Designated Places", 7);
  const place = incorporated ?? cdp;
  const absent = (layer: string) => geographies[layer] === undefined || (Array.isArray(geographies[layer]) && geographies[layer].length === 0);
  if (place) { facts.placeGeoid = place.geoid; facts.placeName = place.name; facts.placeKind = incorporated ? "incorporated" : "census_designated"; }
  const placeStatus = place ? "present" : absent("Incorporated Places") && absent("Census Designated Places") ? "not_in_place" : "unavailable";
  for (const [layer, prefix] of [["Unified School Districts", "unified"], ["Elementary School Districts", "elementary"], ["Secondary School Districts", "secondary"]] as const) {
    const district = geography(layer, 7);
    if (district) { facts[`${prefix}SchoolDistrictGeoid`] = district.geoid; facts[`${prefix}SchoolDistrictName`] = district.name; }
  }
  const tract = geography("Census Tracts", 11, true);
  if (tract) { facts.censusTractGeoid = tract.geoid; facts.censusTractName = tract.name; }
  const complete = facts.stateFips && facts.countyFips && facts.countySubdivisionGeoid && facts.censusTractGeoid && (facts.unifiedSchoolDistrictGeoid || (facts.elementarySchoolDistrictGeoid && facts.secondarySchoolDistrictGeoid));
  return { facts, lookup: { ...lookup, status: complete ? "resolved" : "partial", placeStatus, resolvedAt: new Date(now).toISOString() } };
}

class CensusError extends Error {
  constructor(readonly code: string, readonly retryable = false, readonly retryAfter: string | null = null) { super(code); }
}
function retryDate(header: string | null, now: number): string {
  const target = header && /^\d+$/.test(header.trim()) ? now + Number(header) * 1000 : Date.parse(header ?? "");
  // Invalid dates use the default; valid but excessive delays cannot suspend every
  // household indefinitely. Keep the shared cooldown between 15 minutes and 24 hours.
  const validated = Number.isFinite(target) && target <= 8.64e15 ? target : now + 900_000;
  return new Date(Math.min(now + day, Math.max(now + 900_000, validated))).toISOString();
}
async function readBody(response: Response): Promise<unknown> {
  if (response.redirected || (response.status >= 300 && response.status < 400)) throw new CensusError("redirect");
  if (response.status === 429) throw new CensusError("http_429");
  if (!response.ok) throw new CensusError(`http_${response.status}`, [502, 503, 504].includes(response.status));
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) throw new CensusError("content_type");
  if (Number(response.headers.get("content-length")) > 1048576) throw new CensusError("body_size");
  const reader = response.body?.getReader();
  if (!reader) throw new CensusError("json");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1048576) throw new CensusError("body_size");
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    try { return JSON.parse(bytes.toString("utf8")); } catch { throw new CensusError("json"); }
  } finally { void reader.cancel().catch(() => {}); }
}
export async function lookupAddress(raw: Address, options: CensusOptions = {}): Promise<CensusResult> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const start = now();
  const lookup = newLookup(start);
  const address = normalizedAddress(raw);
  if (!sufficientAddress(address)) return { facts: { ...emptyFacts }, lookup: { ...lookup, status: "insufficient_address", retryAfter: new Date(now() + day).toISOString() } };
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries({ street: address.addressLine, city: address.city, state: address.state, zip: address.zip, benchmark: "Public_AR_Current", vintage: "Current_Current", format: "json", layers: layers.join(",") })) if (value) url.searchParams.set(key, value);
  let failure = new CensusError("transport", true);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (await options.beforeAttempt?.() === false) throw new LookupInterrupted();
    const remaining = 6000 - (now() - start);
    if (remaining <= 0) break;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response: Response | undefined;
    try {
      // Race also bounds a transport/body that fails to honor AbortSignal.
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new CensusError("timeout", true)); }, Math.min(2500, remaining)); });
      const request = (async () => {
        response = await (options.fetchImpl ?? fetch)(url, { method: "GET", cache: "no-store", redirect: "manual", signal: controller.signal });
        if (response.status === 429) throw new CensusError("http_429", false, retryDate(response.headers.get("retry-after"), now()));
        return readBody(response);
      })();
      const body = await Promise.race([request, timeout]);
      try { return parseCensus(body, lookup, now()); } catch { throw new CensusError("schema"); }
    } catch (error) {
      failure = error instanceof CensusError ? error : new CensusError("transport", true);
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
    }
    if (!failure.retryable || attempt === 1) break;
    const jitter = 250 + Math.floor((options.random ?? Math.random)() * 251);
    if (now() - start + jitter >= 6000) break;
    await sleep(jitter);
  }
  return { facts: { ...emptyFacts }, lookup: { ...lookup, status: "unavailable", errorCode: failure.code, retryAfter: failure.retryAfter ?? new Date(now() + day).toISOString() } };
}
