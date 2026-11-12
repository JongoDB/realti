import { jurisdictionsCopy as copy } from "@/lib/copy/jurisdictions";
import type { Jurisdictions } from "@/lib/jurisdictions/model";
import { card, cardTitle } from "./detail-cards";

export function JurisdictionsCard({ value, includeSchools = true }: { value: Jurisdictions; includeSchools?: boolean }) {
  const rows = [
    [copy.state, value.jurisdictionState], [copy.county, value.countyName],
    [copy.subdivision, value.countySubdivisionName],
    [copy.place, value.placeName ?? (value.lookup?.placeStatus === "not_in_place" && ["resolved", "partial"].includes(value.lookup.status) ? copy.notInPlace : null)],
  ];
  const unified = value.unifiedSchoolDistrictName;
  const elementary = value.elementarySchoolDistrictName;
  const secondary = value.secondarySchoolDistrictName;
  if (includeSchools) {
    if (unified) rows.push([copy.unified, unified]);
    if (elementary) rows.push([copy.elementary, elementary]);
    if (secondary) rows.push([copy.secondary, secondary]);
    if (!unified && !elementary && !secondary) rows.push([copy.school, null]);
    if (!unified && elementary && !secondary) rows.push([copy.secondary, null]);
    if (!unified && secondary && !elementary) rows.push([copy.elementary, null]);
  }
  rows.push([copy.tract, value.censusTractGeoid]);
  const hasFacts = value.lookup?.status === "resolved" || value.lookup?.status === "partial";
  return (
    <section aria-labelledby="detail-jurisdictions" className={card}>
      <h2 id="detail-jurisdictions" className={cardTitle}>{copy.title}</h2>
      <dl className="mt-2.5 text-sm">
        {rows.map(([label, name]) => (
          <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 border-t border-line/70 py-2">
            <dt className="text-muted">{label}</dt>
            <dd className="min-w-0 break-words text-right">{name ?? copy.missing}</dd>
          </div>
        ))}
      </dl>
      {rows.some(([, name]) => name === null) ? <p className="mt-3 text-sm text-muted">{copy.ask}</p> : null}
      {hasFacts && value.lookup?.resolvedAt ? (
        <p className="mt-3 text-xs text-muted">
          <a href={value.lookup.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-ink">{copy.source}</a>
          {" · "}<time dateTime={value.lookup.resolvedAt}>{copy.asOf(new Date(value.lookup.resolvedAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }))}</time>
        </p>
      ) : null}
    </section>
  );
}
