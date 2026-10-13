import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { getHome } from "@/lib/homes/commands";
import { factsFromHome } from "../../fact-values";
import { EditFactsForm } from "./edit-facts-form";

export const dynamic = "force-dynamic";

export default async function EditHomePage({ params }: { params: Promise<{ searchId: string; homeId: string }> }) {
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
    />
  );
}
