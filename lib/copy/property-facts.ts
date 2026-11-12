import { formatMoney } from "@/lib/money";

export const propertyFactsCopy = {
  title: "Property facts",
  missing: "Not on file",
  checking: "Checking public records…",
  unavailable: "Source unavailable.",
  updateDue: "Update due",
  previousData: "Update unavailable; showing previously checked data",
  source: (publisher: string) => `Source: ${publisher}`,
  area: (area: string) => `Area: ${area}`,
  asOf: (period: string) => `As of ${period}`,
  missingAsOf: "As-of date: Not on file",
  checked: (date: string) => `Checked ${date}`,
  missingChecked: "Checked: Not on file",
  checkAgain: "Check again",
  deadline: "Some public records are still not on file. Check again to refresh this page.",
  denied: "Property facts are no longer available. Refresh this page to check your access.",
};

// The reader supplies these words with its safe DTO; the panel stays independent of sources.
export const propertyFactsEngineCopy = {
  groups: { hazards: "Hazards", connections: "Water and connections", parcel: "Parcel and costs", schools: "Schools" },
  labels: {
    "flood.zone": "Flood zone", "flood.sfha": "Special Flood Hazard Area",
    "nri.buildingLossRate": "FEMA building-loss rate in this tract", "wildfire.burnProbability": "Wildfire in this county",
    "radon.zone": "Radon zone in this county", "noise.map": "Transportation noise map",
    "water.supply": "Water supply", "internet.providers": "Internet providers in this area", "cell.providers": "Cell providers in this area",
    "parcel.id": "Parcel ID", "parcel.area": "Recorded parcel/building area", "parcel.yearBuilt": "Year built",
    "parcel.assessment": "Assessor value/type", "parcel.tax": "Annual property tax/year",
    "pa.mine": "Mine subsidence", "pa.opa": "OPA assessment", "pa.permits": "L&I permits", "pa.violations": "L&I violations",
  },
  followUps: {
    insurance: "Ask your insurance agent.",
    radon: "Ask your inspector. EPA recommends testing every home for radon, in every zone.",
    noise: "Visit at different times of day and ask your agent.",
    water: "Confirm with the utility or seller.",
    provider: "Confirm availability and speeds with the provider.",
    parcel: "Ask your county assessor or tax collector.",
    mine: "Ask DEP about mining conditions and coverage.",
    philadelphia: "Confirm with Philadelphia OPA or L&I.",
    school: "Ask the school district to confirm assignment/attendance boundaries.",
    reportCard: "Ask the school district for its official state report card.",
  },
  areas: { point: "Address location", tract: "Census tract", county: "County", state: "State", hex8: "H3 resolution 8 area", hex9: "H3 resolution 9 cell", parcel: "Parcel", national: "National" },
  notes: {
    previous: propertyFactsCopy.previousData,
    noMatch: "No matching record returned.",
    unavailable: propertyFactsCopy.unavailable,
    noArea: "Area data has not been loaded. Confirm service with the provider.",
    point: "Address location from US Census Geocoder; confirm with the source.",
    water: "Estimated from mapped service areas. Boundaries may be modeled or incomplete; an unmapped public system may serve this home. Confirm with the utility or seller.",
    wildfire: "Mean for USFS buffered county direct/indirect/transmission zones, excluding minimal-exposure/unmapped pixels; not a home probability.",
    nri: "Not a prediction for this home, an insurance premium or a valuation.",
    bts: "BTS models regional transportation noise. It does not measure noise at this home. Visit at different times of day.",
    sourceOverdue: "Source check overdue",
    schools: "Census districts do not guarantee enrollment or a particular school.",
  },
  mine: (coverageCents: number, annualPremiumCents: number) => `DEP maps underground mining or coal in this area. PA Mine Subsidence Insurance lists residential coverage of ${formatMoney(coverageCents)} for ${formatMoney(annualPremiumCents)} a year. Confirm current terms and your location with DEP.`,
  mineEmpty: "No mapped mining/coal area returned; DEP's map may be incomplete. Confirm with DEP.",
  mineMapped: "DEP maps underground mining or coal in this area. Confirm current terms and your location with DEP.",
  rateVerified: (date: string) => `Rate verified ${date}`,
  yes: "Yes", no: "No",
  publicWater: "Likely public water", privateWell: "Likely private well",
  censusPublisher: "US Census Geocoder",
  schoolLabels: { unified: "Unified school district", elementary: "Elementary school district", secondary: "Secondary school district", missing: "School district", reportCard: "Official state report card" },
  reportCard: (site: string) => `Find this district on ${site}`,
  linkVerified: (date: string) => `Link verified ${date}`,
  nri: (rate: number) => {
    const annual = rate * 100_000;
    const amount = annual > 0 && annual < 1 ? "less than $1" : `about ${formatMoney(Math.round(annual) * 100)}`;
    return `Modeled building loss in this tract: ${amount} per $100,000 of building value per year`;
  },
  wildfire: (probability: number) => `Modeled annual burn probability: ${(probability * 100).toLocaleString("en-US", { maximumSignificantDigits: 3 })}% in this county`,
  radon: (zone: number, county: string | null) => `Modeled radon potential: Zone ${zone}${county ? ` in ${county}` : " in this county"}.`,
  areaValue: (parcel: number | null, building: number | null) => [
    parcel === null ? null : `Parcel: ${parcel.toLocaleString("en-US")} sq ft`,
    building === null ? null : `Building: ${building.toLocaleString("en-US")} sq ft`,
  ].filter(Boolean).join("; "),
  assessment: (cents: number, type: string) => `${formatMoney(cents)} · ${type}`,
  tax: (cents: number, year: number) => `${formatMoney(cents)} · ${year}`,
};
