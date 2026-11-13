import "server-only";
import { propertyFactsEngineCopy as copy } from "@/lib/copy/property-facts";
import type { FactRow, PropertyFacts, PropertyFactSource } from "../../model";

// Expand typed Philadelphia facts into the same provenance-bearing rows as every source.
export function philadelphiaRows(source: PropertyFactSource, facts: PropertyFacts | null, base: FactRow): FactRow[] | null {
  const opa = facts?.["pa.opa"];
  if (source.id === "pa.opa" && opa?.value) {
    const v = opa.value;
    const values: [string, string | null, string | null][] = [
      [copy.philadelphia.opaLabels.account, opa.provenance.sourceRecordId, null],
      [copy.philadelphia.opaLabels.marketValue, copy.money(v.marketValueCents), v.marketValueDate],
      [copy.philadelphia.opaLabels.taxableLand, copy.money(v.taxableLandCents), v.assessmentDate],
      [copy.philadelphia.opaLabels.taxableBuilding, copy.money(v.taxableBuildingCents), v.assessmentDate],
      [copy.philadelphia.opaLabels.area, copy.areaValue(v.parcelSqft, v.buildingSqft) || null, null],
      [copy.philadelphia.opaLabels.yearBuilt, v.yearBuilt === null ? null : String(v.yearBuilt), null],
    ];
    return values.map(([label, value, asOf]) => ({ ...base, label, value, asOf, state: value === null && base.state !== "checking" ? "missing" : base.state }));
  }
  const permits = facts?.["pa.permits"], violations = facts?.["pa.violations"];
  const list = source.id === "pa.permits" ? permits?.value : source.id === "pa.violations" ? violations?.value : null;
  if (list) {
    const note = [base.note, copy.philadelphia.clearance, copy.philadelphia.eventDates].filter(Boolean).join(" ");
    if (!list.records.length) return [{ ...base, value: source.id === "pa.permits" ? copy.philadelphia.emptyPermits : copy.philadelphia.emptyViolations, note }];
    return list.records.map((record, i) => ({ ...base,
      value: "issuedDate" in record ? copy.philadelphia.permit(record) : copy.philadelphia.violation(record),
      asOf: "issuedDate" in record ? record.issuedDate : record.date,
      note: [note, list.more && i === list.records.length - 1 ? copy.philadelphia.more : null].filter(Boolean).join(" "),
    }));
  }
  return null;
}
