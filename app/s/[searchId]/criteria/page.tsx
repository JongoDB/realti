import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { readBrief } from "@/lib/brief/commands";
import { listingStatusValues, propertyTypeValues, starterBrief, type BuyerBrief } from "@/lib/brief/model";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { criteriaEmpty } from "@/lib/copy";
import { listCriteria } from "@/lib/criteria/commands";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";
import { deleteCriterionAction, saveBriefAction } from "./actions";
import { Stepper } from "./brief-controls";

export const dynamic = "force-dynamic";

const criterionErrors = new Set(["validation", "criterion_cap", "forbidden"]);

function numberValue(value: number | null) {
  return value == null ? "" : String(value);
}

function Option({
  name,
  value,
  label,
  checked,
}: {
  name: string;
  value?: string;
  label: string;
  checked: boolean;
}) {
  const id = value ? `brief-${name}-${value}` : `brief-${name}`;
  return (
    <label className="choice" htmlFor={id}>
      <input id={id} type="checkbox" name={name} value={value} defaultChecked={checked} />
      {label}
    </label>
  );
}

function moneyDefault(cents: number | null) {
  if (cents == null) return "";
  return Math.trunc(cents / 100).toLocaleString("en-US");
}

function listValue(values: readonly string[] | null) {
  return values?.join(", ") ?? "";
}

function TextRule({ name, label, defaultValue }: { name: string; label: string; defaultValue: string }) {
  const id = `brief-${name}`;
  return (
    <label className="field" htmlFor={id}>
      {label}
      <input id={id} name={name} type="text" defaultValue={defaultValue} placeholder="Any" autoComplete="off" />
    </label>
  );
}

function BriefForm({
  searchId,
  brief,
  unsaved,
  locked = false,
}: {
  searchId: string;
  brief: BuyerBrief;
  unsaved: boolean;
  locked?: boolean;
}) {
  const sentence =
    !locked && unsaved
      ? "These rules score every home. Save brief after you change them."
      : "These rules score every home.";
  const fields = (
    <>
      <p>{sentence}</p>
      <fieldset className="sheet" disabled={locked}>
        <legend>Size and price</legend>
        <div className="measures">
          <Stepper name="minPrice" label="Price at least" defaultValue={moneyDefault(brief.minPriceCents)} step={25000} inputMode="numeric" money />
          <Stepper name="maxPrice" label="Price at most" defaultValue={moneyDefault(brief.maxPriceCents)} step={25000} inputMode="numeric" money />
          <Stepper name="minBeds" label="Beds at least" defaultValue={numberValue(brief.minBeds)} step={1} inputMode="numeric" />
          <Stepper name="maxBeds" label="Beds at most" defaultValue={numberValue(brief.maxBeds)} step={1} inputMode="numeric" />
          <Stepper name="minBaths" label="Baths at least" defaultValue={numberValue(brief.minBaths)} step={0.5} inputMode="decimal" />
          <Stepper name="maxBaths" label="Baths at most" defaultValue={numberValue(brief.maxBaths)} step={0.5} inputMode="decimal" />
          <Stepper name="minSqft" label="Living area at least" unit="sqft" defaultValue={numberValue(brief.minSqft)} step={100} inputMode="numeric" />
          <Stepper name="maxSqft" label="Living area at most" unit="sqft" defaultValue={numberValue(brief.maxSqft)} step={100} inputMode="numeric" />
          <Stepper name="minAcres" label="Lot at least" unit="acres" defaultValue={numberValue(brief.minAcres)} step={0.25} inputMode="decimal" />
          <Stepper name="maxAcres" label="Lot at most" unit="acres" defaultValue={numberValue(brief.maxAcres)} step={0.25} inputMode="decimal" />
          <Stepper name="minGarageStalls" label="Garage stalls at least" defaultValue={numberValue(brief.minGarageStalls)} step={1} inputMode="numeric" />
          <Stepper name="maxGarageStalls" label="Garage stalls at most" defaultValue={numberValue(brief.maxGarageStalls)} step={1} allowZero inputMode="numeric" />
          <Stepper name="minParking" label="Parking spaces at least" defaultValue={numberValue(brief.minParkingSpaces)} step={1} inputMode="numeric" />
          <Stepper name="maxParking" label="Parking spaces at most" defaultValue={numberValue(brief.maxParkingSpaces)} step={1} allowZero inputMode="numeric" />
          <Stepper name="minStories" label="Stories at least" defaultValue={numberValue(brief.minStories)} step={1} blankStart={1} inputMode="numeric" />
          <Stepper name="maxStories" label="Stories at most" defaultValue={numberValue(brief.maxStories)} step={1} blankStart={1} inputMode="numeric" />
          <Stepper name="minPricePerSqft" label="Price per sqft at least" defaultValue={moneyDefault(brief.minPricePerSqftCents)} step={10} blankStart={200} inputMode="numeric" money />
          <Stepper name="maxPricePerSqft" label="Price per sqft at most" defaultValue={moneyDefault(brief.maxPricePerSqftCents)} step={10} blankStart={200} inputMode="numeric" money />
        </div>
        <p className="hint">Clear a number for Any. Price per sqft is the price divided by living area. Parking counts parking spaces, not garage stalls. 0 on a garage or parking maximum means none. Stories is how many floors the home has.</p>
      </fieldset>
      <fieldset className="sheet" disabled={locked}>
        <legend>Home type</legend>
        <div className="choices pairs">
          {propertyTypeValues.map((value) => (
            <Option
              key={value}
              name="allowType"
              value={value}
              label={propertyPhrase(value)}
              checked={brief.allowedPropertyTypes?.includes(value) ?? false}
            />
          ))}
        </div>
        <p className="hint">Check the types you will consider. Clear every box for any type.</p>
      </fieldset>
      <fieldset className="sheet" disabled={locked}>
        <legend>Listing status</legend>
        <div className="choices pairs">
          {listingStatusValues.map((value) => (
            <Option
              key={value}
              name="allowStatus"
              value={value}
              label={statusPhrase(value)}
              checked={brief.allowedStatuses?.includes(value) ?? false}
            />
          ))}
        </div>
        <p className="hint">Check the statuses you will consider. Clear every box for any status.</p>
      </fieldset>
      <fieldset className="sheet" disabled={locked}>
        <legend>Place</legend>
        <TextRule name="cities" label="Cities" defaultValue={listValue(brief.allowedCities)} />
        <TextRule name="states" label="States" defaultValue={listValue(brief.allowedStates)} />
        <TextRule name="zips" label="ZIP codes" defaultValue={listValue(brief.allowedZips)} />
        <p className="hint">Leave a field empty for anywhere. Separate cities with commas. Separate states and ZIP codes with commas or spaces. A home has to match one city you list, one state you list, and one ZIP you list. A blank city, state, or ZIP on the home stays unknown.</p>
      </fieldset>
      <fieldset className="sheet" disabled={locked}>
        <legend>From the listing</legend>
        <div className="measures">
          <Stepper name="minYear" label="Year built at least" defaultValue={numberValue(brief.minYearBuilt)} step={1} blankStart={2000} inputMode="numeric" />
          <Stepper name="maxYear" label="Year built at most" defaultValue={numberValue(brief.maxYearBuilt)} step={1} blankStart={2000} inputMode="numeric" />
          <Stepper name="minDays" label="Days on market at least" defaultValue={numberValue(brief.minDaysOnMarket)} step={1} inputMode="numeric" />
          <Stepper name="maxDays" label="Days on market at most" defaultValue={numberValue(brief.maxDaysOnMarket)} step={1} inputMode="numeric" />
          <Stepper name="maxHoa" label="HOA at most" unit="a month" defaultValue={moneyDefault(brief.maxHoaMonthlyCents)} step={25} inputMode="numeric" money allowZero />
          <Stepper name="maxTax" label="Annual tax at most" defaultValue={moneyDefault(brief.maxTaxAnnualCents)} step={500} inputMode="numeric" money />
        </div>
        <p className="hint">Each one compares a number on the home. A missing number stays unknown. 0 for HOA means no monthly fee. Clear a field for any.</p>
      </fieldset>
      {locked ? null : (
        <button className="primary min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">
          Save brief
        </button>
      )}
    </>
  );
  if (locked) return <div className="sheet-form">{fields}</div>;
  return (
    <form action={saveBriefAction} className="sheet-form">
      <input type="hidden" name="searchId" value={searchId} />
      {fields}
    </form>
  );
}

export default async function CriteriaPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string }>;
  searchParams: Promise<{ error?: string; field?: string }>;
}) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/criteria`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const listed = await listCriteria(session.user.id, searchId);
  if (!listed.ok) notFound();
  const query = await searchParams;
  const error =
    (query.field === "criterion" || query.field === "brief") && query.error && criterionErrors.has(query.error)
      ? query.error
      : null;
  const buyer = access.role === "buyer";
  const brief = await readBrief(searchId);

  return (
    <main className="legacy mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1 data-guide="brief">Brief</h1>
      <BriefForm searchId={searchId} brief={brief ?? starterBrief} unsaved={!brief} locked={!buyer} />
      {error ? <p className="error">{error}</p> : null}
      {listed.criteria.length === 0 ? (
        <p>{criteriaEmpty}</p>
      ) : (
        <ul className="people">
          {listed.criteria.map((criterion) => (
            <li key={criterion.id} className="person">
              <p>{criterion.label}</p>
              <p className="facts">
                <span>{`pass ${criterion.pass}`}</span> <span>{`fail ${criterion.fail}`}</span>{" "}
                <span>{`unknown ${criterion.unknown}`}</span>
              </p>
              {buyer ? (
                <form action={deleteCriterionAction}>
                  <input type="hidden" name="searchId" value={searchId} />
                  <input type="hidden" name="criterionId" value={criterion.id} />
                  <button className="danger min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">Delete</button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
