import { getEnv } from "@/lib/env";
export const maxDuration = 90;

import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { getHome } from "@/lib/homes/commands";
import { factNames, factsFromHome, type FactName } from "../../fact-values";
import { EditFactsForm } from "./edit-facts-form";

export const dynamic = "force-dynamic";

// The home page's unknown fit rows link here as ?focus=<field>#<field> (detail-cards.tsx FitCard).
function focusField(value: string | string[] | undefined): FactName | null {
  const field = Array.isArray(value) ? value[0] : value;
  return field && (factNames as readonly string[]).includes(field) ? (field as FactName) : null;
}

export default async function EditHomePage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string; homeId: string }>;
  searchParams?: Promise<{ focus?: string | string[] }>;
}) {
  const { searchId, homeId } = await params;
  const focus = focusField((await searchParams)?.focus);
  const session = await getSession();
  if (!session) {
    const origin = getEnv().BETTER_AUTH_URL;
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/${homeId}/edit`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId, ["buyer", "partner"]);
  if (!access.ok) notFound();
  const loaded = await getHome(session.user.id, searchId, homeId);
  if (!loaded.ok) notFound();
  const home = loaded.home;
  return (
    <EditFactsForm
      searchId={searchId}
      homeId={home.id}
      link={home.sourceUrl}
      source={home.source}
      initial={factsFromHome(home.facts, home.traits)}
      imageUrl={home.imageUrl}
      cover={home.photos[0]?.url ?? null}
      priceHidden={home.hiddenFacts.includes("priceCents")}
      focus={focus}
    />
  );
}
