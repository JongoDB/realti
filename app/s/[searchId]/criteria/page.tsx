import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { readBrief } from "@/lib/brief/commands";
import { describeBrief } from "@/lib/brief/format";
import { starterBrief, type BuyerBrief } from "@/lib/brief/model";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { criteriaEmpty } from "@/lib/copy";
import { listCriteria } from "@/lib/criteria/commands";
import { deleteCriterionAction, saveBriefAction } from "./actions";

export const dynamic = "force-dynamic";

const criterionErrors = new Set(["validation", "criterion_cap", "forbidden"]);

function dollars(cents: number | null) {
  if (cents == null) return "";
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, "0")}`;
}

function numberValue(value: number | null) {
  return value == null ? "" : String(value);
}

function Check({ name, label, checked }: { name: string; label: string; checked: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input type="checkbox" name={name} defaultChecked={checked} />
      {label}
    </label>
  );
}

function NumberField({
  id,
  label,
  defaultValue,
  inputMode,
}: {
  id: string;
  label: string;
  defaultValue: string;
  inputMode: "decimal" | "numeric";
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} name={id} inputMode={inputMode} defaultValue={defaultValue} />
    </div>
  );
}

function BriefForm({ searchId, brief }: { searchId: string; brief: BuyerBrief }) {
  return (
    <form action={saveBriefAction} className="flex flex-col gap-4">
      <input type="hidden" name="searchId" value={searchId} />
      <fieldset className="flex flex-col gap-3 border border-line p-3">
        <legend>Required</legend>
        <Check name="excludeManufactured" label="Not a manufactured home" checked={brief.excludeManufactured} />
        <NumberField id="minAcres" label="Lot, acres" defaultValue={numberValue(brief.minAcres)} inputMode="decimal" />
        <NumberField id="minSqft" label="Living area, sqft" defaultValue={numberValue(brief.minSqft)} inputMode="numeric" />
        <NumberField id="minBeds" label="Beds" defaultValue={numberValue(brief.minBeds)} inputMode="numeric" />
        <NumberField id="minBaths" label="Baths" defaultValue={numberValue(brief.minBaths)} inputMode="decimal" />
        <Check name="requireForcedAir" label="Forced air" checked={brief.requireForcedAir} />
        <Check name="foundationCrawlOrBasement" label="Crawl space or basement" checked={brief.foundationCrawlOrBasement} />
        <NumberField
          id="minGarageStalls"
          label="Garage stalls"
          defaultValue={numberValue(brief.minGarageStalls)}
          inputMode="numeric"
        />
        <Check name="neighborsNoneOrMinimal" label="Neighbors none or minimal" checked={brief.neighborsNoneOrMinimal} />
        <Check name="hoaNone" label="No HOA" checked={brief.hoaNone} />
        <Check name="noSubdivision" label="No subdivision" checked={brief.noSubdivision} />
        <Check name="outsideCity" label="Outside city limits" checked={brief.outsideCity} />
        <Check name="carpetNoneOrMinimal" label="Carpet none or minimal" checked={brief.carpetNoneOrMinimal} />
        <Check name="quietRoad" label="Quiet road" checked={brief.quietRoad} />
        <NumberField id="maxPrice" label="Price at most" defaultValue={dollars(brief.maxPriceCents)} inputMode="decimal" />
      </fieldset>
      <fieldset className="flex flex-col gap-3 border border-line p-3">
        <legend>Bonus</legend>
        <Check name="bonusOutbuilding" label="Outbuilding" checked={brief.bonusOutbuilding} />
        <Check name="bonusFenced" label="Fenced yard" checked={brief.bonusFenced} />
        <Check name="bonusFinishedBasement" label="Finished basement" checked={brief.bonusFinishedBasement} />
        <Check name="bonusAppliances" label="Appliances included" checked={brief.bonusAppliances} />
      </fieldset>
      <button className="primary min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">Save brief</button>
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
  const described = brief ? describeBrief(brief) : null;

  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1>Brief</h1>
      {buyer ? (
        <>
          {brief ? null : <p>The brief is not saved yet.</p>}
          <BriefForm searchId={searchId} brief={brief ?? starterBrief} />
        </>
      ) : described ? (
        <>
          <h2>Required</h2>
          <ul>
            {described.required.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {described.bonus.length > 0 ? (
            <>
              <h2>Bonus</h2>
              <ul>
                {described.bonus.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : (
        <p>No brief saved yet.</p>
      )}
      {error ? <p className="error">{error}</p> : null}
      {listed.criteria.length === 0 ? (
        <p>{criteriaEmpty}</p>
      ) : (
        <ul>
          {listed.criteria.map((criterion) => (
            <li key={criterion.id} className="border-b border-line py-3">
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
