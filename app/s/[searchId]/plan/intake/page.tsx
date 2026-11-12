import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { planCopy as copy } from "@/lib/copy/plan";
import { readIntakeView } from "@/lib/plans/read";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { JurisdictionsCard } from "../../homes/[homeId]/jurisdictions-card";
import { IntakeForm } from "./intake-form";

export const dynamic = "force-dynamic";
export default async function IntakePage({ params, searchParams }: { params: Promise<{ searchId: string }>; searchParams: Promise<{ homeId?: string }> }) {
  const { searchId } = await params;
  const session = await getSession();
  if (!session) redirect("/login");
  const { homeId } = await searchParams;
  const view = await readIntakeView(session.user.id, searchId, homeId === "" ? null : homeId);
  if (!view.ok) notFound();
  if (!view.household) return <main className="mx-auto max-w-xl px-4 py-8"><h1 className="font-display text-3xl font-bold">{copy.title}</h1><p className="mt-4 text-muted">{copy.basis}</p></main>;
  return <main className="mx-auto w-full max-w-xl px-4 py-8 sm:px-6">
    <Link className="inline-flex min-h-11 items-center text-sm text-muted underline" href={`/s/${searchId}`}>Back to homes</Link>
    <h1 className="mt-3 font-display text-[34px] leading-tight font-bold tracking-tight text-ink">{copy.title}</h1>
    <p className="mt-3 text-sm leading-relaxed text-muted">{copy.intro}</p>
    <form method="get" noValidate className="my-6 space-y-3 rounded-card border border-line bg-surface p-4">
      <Label htmlFor="intake-home">Saved home</Label>
      <select id="intake-home" name="homeId" defaultValue={view.home?.id ?? ""} className="min-h-11 w-full rounded-control border border-line bg-surface px-3 text-base">
        <option value="">No home selected</option>
        {view.savedHomes.map(home => <option key={home.id} value={home.id}>{home.address}</option>)}
      </select>
      <Button type="submit" variant="secondary">Show questions</Button>
      <p className="text-xs text-muted">{view.home ? `Answers below belong to ${view.home.address}.` : "Choose a saved home for HOA, condominium, well and septic questions. Location comes from Census and cannot be typed."}</p>
    </form>
    {view.home ? <div className="mb-6"><JurisdictionsCard value={view.home.jurisdictions} />
      {view.home.jurisdictions.lookup?.returnedVintage?.name ? <p className="mt-2 text-xs text-muted">Census vintage: {view.home.jurisdictions.lookup.returnedVintage.name}</p> : null}
    </div> : null}
    <IntakeForm key={view.home ? `${view.home.id}:${view.home.addressKey}` : "household"} searchId={searchId} view={view} />
  </main>;
}
