import { summaryHelper } from "@/lib/copy";

const propertyTypes = [
  "single_family",
  "condo",
  "townhouse",
  "multi_family",
  "manufactured",
  "land",
  "other",
] as const;

const statuses = ["active", "pending", "contingent", "sold", "off_market", "unsure"] as const;

export type FactDefaults = {
  addressLine?: string;
  city?: string;
  state?: string;
  zip?: string;
  price?: string;
  hoa?: string;
  tax?: string;
  beds?: string;
  baths?: string;
  sqft?: string;
  lotSqft?: string;
  yearBuilt?: string;
  daysOnMarket?: string;
  propertyType?: string;
  status?: string;
  parkingSpaces?: string;
  garage?: string;
  summary?: string;
};

function FieldError({ error, field, name }: { error?: string; field?: string; name: string }) {
  if (!error || field !== name) return null;
  return <p>{error}</p>;
}

export function FactFields({
  defaults,
  error,
  field,
}: {
  defaults?: FactDefaults;
  error?: string;
  field?: string;
}) {
  const value = defaults ?? {};
  return (
    <>
      <label htmlFor="addressLine">Address</label>
      <input id="addressLine" name="addressLine" defaultValue={value.addressLine ?? ""} />
      <FieldError error={error} field={field} name="addressLine" />
      <label htmlFor="city">City</label>
      <input id="city" name="city" defaultValue={value.city ?? ""} />
      <FieldError error={error} field={field} name="city" />
      <label htmlFor="state">State</label>
      <input id="state" name="state" defaultValue={value.state ?? ""} maxLength={2} />
      <FieldError error={error} field={field} name="state" />
      <label htmlFor="zip">ZIP</label>
      <input id="zip" name="zip" defaultValue={value.zip ?? ""} />
      <FieldError error={error} field={field} name="zip" />
      <label htmlFor="price">Price</label>
      <input id="price" name="price" inputMode="decimal" defaultValue={value.price ?? ""} />
      <FieldError error={error} field={field} name="price" />
      <label htmlFor="hoa">HOA monthly</label>
      <input id="hoa" name="hoa" inputMode="decimal" defaultValue={value.hoa ?? ""} />
      <FieldError error={error} field={field} name="hoa" />
      <label htmlFor="tax">Annual tax</label>
      <input id="tax" name="tax" inputMode="decimal" defaultValue={value.tax ?? ""} />
      <FieldError error={error} field={field} name="tax" />
      <label htmlFor="beds">Beds</label>
      <input id="beds" name="beds" inputMode="numeric" defaultValue={value.beds ?? ""} />
      <FieldError error={error} field={field} name="beds" />
      <label htmlFor="baths">Baths</label>
      <input id="baths" name="baths" inputMode="decimal" defaultValue={value.baths ?? ""} />
      <FieldError error={error} field={field} name="baths" />
      <label htmlFor="sqft">Sqft</label>
      <input id="sqft" name="sqft" inputMode="numeric" defaultValue={value.sqft ?? ""} />
      <FieldError error={error} field={field} name="sqft" />
      <label htmlFor="lotSqft">Lot sqft</label>
      <input id="lotSqft" name="lotSqft" inputMode="numeric" defaultValue={value.lotSqft ?? ""} />
      <FieldError error={error} field={field} name="lotSqft" />
      <label htmlFor="yearBuilt">Year built</label>
      <input id="yearBuilt" name="yearBuilt" inputMode="numeric" defaultValue={value.yearBuilt ?? ""} />
      <FieldError error={error} field={field} name="yearBuilt" />
      <label htmlFor="daysOnMarket">Days on market</label>
      <input id="daysOnMarket" name="daysOnMarket" inputMode="numeric" defaultValue={value.daysOnMarket ?? ""} />
      <FieldError error={error} field={field} name="daysOnMarket" />
      <label htmlFor="parkingSpaces">Parking spaces</label>
      <input id="parkingSpaces" name="parkingSpaces" inputMode="decimal" defaultValue={value.parkingSpaces ?? ""} />
      <FieldError error={error} field={field} name="parkingSpaces" />
      <label htmlFor="propertyType">Property type</label>
      <select id="propertyType" name="propertyType" defaultValue={value.propertyType ?? ""}>
        <option value="">Not entered</option>
        {propertyTypes.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
      <FieldError error={error} field={field} name="propertyType" />
      <label htmlFor="status">Status</label>
      <select id="status" name="status" defaultValue={value.status ?? ""}>
        <option value="">Not entered</option>
        {statuses.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
      <FieldError error={error} field={field} name="status" />
      <label htmlFor="garage">Garage</label>
      <select id="garage" name="garage" defaultValue={value.garage ?? ""}>
        <option value="">Not entered</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
      <FieldError error={error} field={field} name="garage" />
      <label htmlFor="summary">{summaryHelper}</label>
      <textarea id="summary" name="summary" maxLength={500} defaultValue={value.summary ?? ""} />
      <FieldError error={error} field={field} name="summary" />
      {error && !field ? <p>{error}</p> : null}
    </>
  );
}
