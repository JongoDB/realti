import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { saveHomeLabel } from "@/lib/copy";
import { saveHomeAction } from "../actions";
import { FactFields } from "../fact-fields";
import { ListingUrlField } from "./url-field";

export const dynamic = "force-dynamic";

export default async function AddHomePage({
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
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/new`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId, ["buyer", "partner"]);
  if (!access.ok) notFound();
  const query = await searchParams;
  const error = query.error ?? undefined;
  return (
    <main className="mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1>{saveHomeLabel}</h1>
      <form action={saveHomeAction} className="flex flex-col gap-3">
        <input type="hidden" name="searchId" value={searchId} />
        <ListingUrlField />
        <FactFields error={error} field={query.field} />
        <button className="min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">
          {saveHomeLabel}
        </button>
      </form>
    </main>
  );
}
