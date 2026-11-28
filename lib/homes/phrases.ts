// Display words for stored property types and listing statuses, shared by the Brief, the homes
// list and the home page (docs/specs/ci-hardening.md § RLT-33: kept when the legacy criteria
// module was retired). Unknown values read as themselves.
const propertyWords: Record<string, string> = {
  single_family: "Single family",
  condo: "Condo",
  townhouse: "Townhouse",
  multi_family: "Multi-family",
  manufactured: "Manufactured",
  land: "Land",
  other: "Other",
};

const statusWords: Record<string, string> = {
  active: "For sale",
  pending: "Pending",
  contingent: "Contingent",
  sold: "Sold",
  off_market: "Off market",
  unsure: "Not sure",
};

export function propertyPhrase(value: string) {
  return propertyWords[value] ?? value;
}

export function statusPhrase(value: string) {
  return statusWords[value] ?? value;
}
