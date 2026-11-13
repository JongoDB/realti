import "server-only";
import { z } from "zod";
import { opaValueSchema, type Registration } from "../../model";
import { eventDate, matchOpa, philadelphiaSource, provenance } from "./philadelphia";

export function opaSource(registration: Registration["sources"][number]) {
  return philadelphiaSource(registration, source => async (context, deps) => {
    const match = await matchOpa(context, deps);
    if (!match.account) return { status: "missing", reason: match.reason, facts: {} };
    const row = match.row;
    let invalid = false;
    const numeric = (field: string, money = false) => {
      const raw = row[field];
      if (raw === null) return null;
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > (money ? Number.MAX_SAFE_INTEGER / 100 : Number.MAX_SAFE_INTEGER)) { invalid = true; return null; }
      return money ? Math.round(raw * 100) : raw;
    };
    const date = (field: string) => {
      if (!(field in row)) { invalid = true; return null; }
      try { return eventDate(row[field]); } catch { invalid = true; return null; }
    };
    const rawYear = row.year_built;
    const unknownYear = rawYear === null || rawYear === 0 || rawYear === "0" || rawYear === "0000";
    const year = typeof rawYear === "string" && /^\d{4}$/.test(rawYear) ? Number(rawYear) : rawYear;
    const validYear = z.number().int().min(1000).max(3000).safeParse(year);
    if (!unknownYear && !validYear.success) invalid = true;
    const value = opaValueSchema.parse({
      assessmentDate: date("assessment_date"), marketValueCents: numeric("market_value", true), marketValueDate: date("market_value_date"),
      taxableLandCents: numeric("taxable_land", true), taxableBuildingCents: numeric("taxable_building", true),
      parcelSqft: numeric("total_area"), buildingSqft: numeric("total_livable_area"), yearBuilt: validYear.success ? validYear.data : null,
    });
    return { status: invalid ? "partial" : "ready", ...(invalid ? { reason: "bad_response" as const } : {}), facts: { "pa.opa": {
      key: "pa.opa", value, provenance: provenance(source, match.account, deps),
    } } };
  });
}
