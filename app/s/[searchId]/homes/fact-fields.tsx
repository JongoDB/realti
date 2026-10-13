import {
  carpetValues,
  foundationValues,
  hoaValues,
  hvacValues,
  jurisdictionValues,
  neighborValues,
  roadValues,
} from "@/lib/brief/model";
import { summaryHelper } from "@/lib/copy";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";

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
  stories?: string;
  lotSqft?: string;
  yearBuilt?: string;
  daysOnMarket?: string;
  propertyType?: string;
  status?: string;
  parkingSpaces?: string;
  garage?: string;
  summary?: string;
  hvac?: string;
  foundation?: string;
  garageStalls?: string;
  neighbors?: string;
  hoaPresence?: string;
  subdivision?: string;
  jurisdiction?: string;
  carpet?: string;
  road?: string;
  outbuilding?: string;
  fenced?: string;
  finishedBasement?: string;
  appliances?: string;
};

function FieldError({ error, field, name }: { error?: string; field?: string; name: string }) {
  if (!error || field !== name) return null;
  return <p className="error">{error}</p>;
}

function TextField({
  id,
  label,
  defaultValue,
  inputMode,
  maxLength,
  autoComplete,
  error,
  field,
}: {
  id: string;
  label: string;
  defaultValue?: string;
  inputMode?: "decimal" | "numeric" | "text";
  maxLength?: number;
  autoComplete?: string;
  error?: string;
  field?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete={autoComplete}
        defaultValue={defaultValue ?? ""}
      />
      <FieldError error={error} field={field} name={id} />
    </div>
  );
}

function SelectField({
  id,
  label,
  defaultValue,
  options,
  error,
  field,
}: {
  id: string;
  label: string;
  defaultValue?: string;
  options: readonly (readonly [string, string])[];
  error?: string;
  field?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} name={id} defaultValue={defaultValue ?? ""}>
        <option value="">Not entered</option>
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
      <FieldError error={error} field={field} name={id} />
    </div>
  );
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
      <TextField
        id="addressLine"
        label="Address"
        autoComplete="street-address"
        defaultValue={value.addressLine}
        error={error}
        field={field}
      />
      <TextField id="city" label="City" autoComplete="address-level2" defaultValue={value.city} error={error} field={field} />
      <TextField
        id="state"
        label="State"
        autoComplete="address-level1"
        maxLength={2}
        defaultValue={value.state}
        error={error}
        field={field}
      />
      <TextField id="zip" label="ZIP" autoComplete="postal-code" defaultValue={value.zip} error={error} field={field} />
      <TextField id="price" label="Price" inputMode="decimal" defaultValue={value.price} error={error} field={field} />
      <TextField id="beds" label="Beds" inputMode="numeric" defaultValue={value.beds} error={error} field={field} />
      <TextField id="baths" label="Baths" inputMode="decimal" defaultValue={value.baths} error={error} field={field} />
      <TextField id="sqft" label="Living area" inputMode="numeric" defaultValue={value.sqft} error={error} field={field} />
      <TextField id="stories" label="Stories" inputMode="numeric" defaultValue={value.stories} error={error} field={field} />
      <div className="field">
        <label htmlFor="status">Status</label>
        <select id="status" name="status" defaultValue={value.status ?? ""}>
          <option value="">Not entered</option>
          {statuses.map((item) => (
            <option key={item} value={item}>
              {statusPhrase(item)}
            </option>
          ))}
        </select>
        <FieldError error={error} field={field} name="status" />
      </div>
      <div className="field">
        <label htmlFor="summary">{summaryHelper}</label>
        <textarea id="summary" name="summary" maxLength={500} defaultValue={value.summary ?? ""} />
        <FieldError error={error} field={field} name="summary" />
      </div>
      <details>
        <summary className="flex min-h-11 items-center">More facts</summary>
      <TextField id="hoa" label="HOA monthly" inputMode="decimal" defaultValue={value.hoa} error={error} field={field} />
      <TextField id="tax" label="Annual tax" inputMode="decimal" defaultValue={value.tax} error={error} field={field} />
      <TextField id="lotSqft" label="Lot sqft" inputMode="numeric" defaultValue={value.lotSqft} error={error} field={field} />
      <TextField
        id="yearBuilt"
        label="Year built"
        inputMode="numeric"
        defaultValue={value.yearBuilt}
        error={error}
        field={field}
      />
      <TextField
        id="daysOnMarket"
        label="Days on market"
        inputMode="numeric"
        defaultValue={value.daysOnMarket}
        error={error}
        field={field}
      />
      <TextField
        id="parkingSpaces"
        label="Parking spaces"
        inputMode="decimal"
        defaultValue={value.parkingSpaces}
        error={error}
        field={field}
      />
      <div className="field">
        <label htmlFor="propertyType">Property type</label>
        <select id="propertyType" name="propertyType" defaultValue={value.propertyType ?? ""}>
          <option value="">Not entered</option>
          {propertyTypes.map((item) => (
            <option key={item} value={item}>
              {propertyPhrase(item)}
            </option>
          ))}
        </select>
        <FieldError error={error} field={field} name="propertyType" />
      </div>
      <div className="field">
        <label htmlFor="garage">Garage</label>
        <select id="garage" name="garage" defaultValue={value.garage ?? ""}>
          <option value="">Not entered</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
        <FieldError error={error} field={field} name="garage" />
      </div>
      <SelectField
        id="hvac"
        label="Heat and cool"
        defaultValue={value.hvac}
        options={hvacValues.map((item) => [item, item === "forced_air" ? "Forced air" : "Other"])}
        error={error}
        field={field}
      />
      <SelectField
        id="foundation"
        label="Foundation"
        defaultValue={value.foundation}
        options={foundationValues.map((item) => [
          item,
          item === "crawl" ? "Crawl space" : item === "basement" ? "Basement" : item === "slab" ? "Slab" : "Other",
        ])}
        error={error}
        field={field}
      />
      <TextField
        id="garageStalls"
        label="Garage stalls"
        inputMode="numeric"
        defaultValue={value.garageStalls}
        error={error}
        field={field}
      />
      <SelectField
        id="neighbors"
        label="Neighbors"
        defaultValue={value.neighbors}
        options={neighborValues.map((item) => [item, item[0]?.toUpperCase() + item.slice(1)])}
        error={error}
        field={field}
      />
      <SelectField
        id="hoaPresence"
        label="HOA"
        defaultValue={value.hoaPresence}
        options={hoaValues.map((item) => [item, item === "none" ? "None" : "Yes"])}
        error={error}
        field={field}
      />
      <SelectField
        id="subdivision"
        label="Subdivision"
        defaultValue={value.subdivision}
        options={[
          ["false", "No"],
          ["true", "Yes"],
        ]}
        error={error}
        field={field}
      />
      <SelectField
        id="jurisdiction"
        label="City limits"
        defaultValue={value.jurisdiction}
        options={jurisdictionValues.map((item) => [item, item === "outside_city" ? "Outside city limits" : "Inside city limits"])}
        error={error}
        field={field}
      />
      <SelectField
        id="carpet"
        label="Carpet"
        defaultValue={value.carpet}
        options={carpetValues.map((item) => [item, item[0]?.toUpperCase() + item.slice(1)])}
        error={error}
        field={field}
      />
      <SelectField
        id="road"
        label="Road"
        defaultValue={value.road}
        options={roadValues.map((item) => [item, item[0]?.toUpperCase() + item.slice(1)])}
        error={error}
        field={field}
      />
      <SelectField
        id="outbuilding"
        label="Outbuilding"
        defaultValue={value.outbuilding}
        options={[
          ["true", "Yes"],
          ["false", "No"],
        ]}
        error={error}
        field={field}
      />
      <SelectField
        id="fenced"
        label="Fenced yard"
        defaultValue={value.fenced}
        options={[
          ["true", "Yes"],
          ["false", "No"],
        ]}
        error={error}
        field={field}
      />
      <SelectField
        id="finishedBasement"
        label="Finished basement"
        defaultValue={value.finishedBasement}
        options={[
          ["true", "Yes"],
          ["false", "No"],
        ]}
        error={error}
        field={field}
      />
      <SelectField
        id="appliances"
        label="Appliances included"
        defaultValue={value.appliances}
        options={[
          ["true", "Yes"],
          ["false", "No"],
        ]}
        error={error}
        field={field}
      />
      </details>
      {error && !field ? <p className="error">{error}</p> : null}
    </>
  );
}
