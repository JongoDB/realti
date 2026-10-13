import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { addHomeLabel, addTheseHomesLabel, pasteLinksHelper, pasteLinksLabel, pasteLinksPlaceholder } from "@/lib/copy";
import { importHomesAction, saveHomeAction } from "../actions";
import { ImportForm } from "./import-form";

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
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const query = await searchParams;
  const error = query.error ?? undefined;
  return (
    <main className="legacy mx-auto flex w-full max-w-[40rem] flex-col gap-3">
      <h1>{addHomeLabel}</h1>
      <form action={saveHomeAction} className="flex flex-col gap-3">
        <input type="hidden" name="searchId" value={searchId} />
        <ImportForm searchId={searchId} error={error} field={query.field} />
        <button className="primary min-h-11 min-w-11" style={{ minHeight: 44, minWidth: 44 }} type="submit">
          {addHomeLabel}
        </button>
      </form>
      <form action={importHomesAction} className="flex flex-col gap-3">
        <input type="hidden" name="searchId" value={searchId} />
        <label htmlFor="links">{pasteLinksLabel}</label>
        <textarea id="links" name="links" rows={8} placeholder={pasteLinksPlaceholder} style={{ minHeight: "8rem" }} />
        <p>{pasteLinksHelper}</p>
        <button className="primary" type="submit">
          {addTheseHomesLabel}
        </button>
      </form>
    </main>
  );
}
