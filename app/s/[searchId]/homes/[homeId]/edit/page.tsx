import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { pastedLinkLabel, saveHomeLabel } from "@/lib/copy";
import { getHome } from "@/lib/homes/commands";
import { updateHomeAction } from "../../actions";
import { FactFields, type FactDefaults } from "../../fact-fields";

export const dynamic = "force-dynamic";

function centsToDollars(cents: number | null) {
  if (cents == null) return "";
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, "0")}`;
}

function numberText(value: number | null) {
  return value == null ? "" : String(value);
}

export default async function EditHomePage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string; homeId: string }>;
  searchParams: Promise<{ error?: string; field?: string }>;
}) {
  const { searchId, homeId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/${homeId}/edit`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId, ["buyer", "partner"]);
  if (!access.ok) notFound();
  const loaded = await getHome(session.user.id, searchId, homeId);
  if (!loaded.ok) notFound();
  const facts = loaded.home.facts;
  const traits = loaded.home.traits;
  const flag = (value: boolean | null | undefined) => (value == null ? "" : String(value));
  const defaults: FactDefaults = {
    addressLine: facts.addressLine ?? "",
    city: facts.city ?? "",
    state: facts.state ?? "",
    zip: facts.zip ?? "",
    price: centsToDollars(facts.priceCents),
    hoa: centsToDollars(facts.hoaMonthlyCents),
    tax: centsToDollars(facts.taxAnnualCents),
    beds: numberText(facts.beds),
    baths: numberText(facts.baths),
    sqft: numberText(facts.sqft),
    stories: numberText(traits.stories ?? null),
    lotSqft: numberText(facts.lotSqft),
    yearBuilt: numberText(facts.yearBuilt),
    daysOnMarket: numberText(facts.daysOnMarket),
    parkingSpaces: numberText(facts.parkingSpaces),
    propertyType: facts.propertyType ?? "",
    status: facts.status ?? "",
    garage: facts.garage == null ? "" : String(facts.garage),
    summary: facts.summary ?? "",
    hvac: traits.hvac ?? "",
    foundation: traits.foundation ?? "",
    garageStalls: numberText(traits.garageStalls ?? null),
    neighbors: traits.neighbors ?? "",
    hoaPresence: traits.hoa ?? "",
    subdivision: flag(traits.subdivision),
    jurisdiction: traits.jurisdiction ?? "",
    carpet: traits.carpet ?? "",
    road: traits.road ?? "",
    outbuilding: flag(traits.outbuilding),
    fenced: flag(traits.fenced),
    finishedBasement: flag(traits.finishedBasement),
    appliances: flag(traits.appliances),
  };
  const query = await searchParams;
  return (
    <main className="legacy mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1>Edit home</h1>
      <p>{pastedLinkLabel}</p>
      <p>{loaded.home.sourceUrl}</p>
      <form action={updateHomeAction} className="flex flex-col gap-3">
        <input type="hidden" name="searchId" value={searchId} />
        <input type="hidden" name="homeId" value={homeId} />
        <FactFields defaults={defaults} error={query.error} field={query.field} />
        <button className="primary min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">
          {saveHomeLabel}
        </button>
      </form>
    </main>
  );
}
