import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getSession } from "@/lib/auth";
import { readStepCompletion } from "@/lib/plans/completion";
import { StepCompletion } from "@/components/realti/plan/step-completion";
import { ComponentsGallery } from "./gallery";

// Served at /__e2e/components, like /__e2e/primitives: "%5F" is an escaped "_", since a folder
// starting with "_" is private and never routed. It shows every shared home component in every
// state, for Playwright, screenshots, and axe. Without E2E=1 (production included) it is a 404.
export const metadata: Metadata = { title: "Components gallery" };

export default async function Page({ searchParams }: { searchParams: Promise<{ searchId?: string; stepId?: string }> }) {
  // Read the flag per request, so a build made without it can't bake in either answer.
  await connection();
  if (process.env.E2E !== "1") notFound();
  const { searchId, stepId } = await searchParams;
  if (searchId && stepId) {
    const session = await getSession();
    const result = await readStepCompletion(session?.user.id ?? null, searchId, stepId);
    if (!result.ok) notFound();
    return <main className="mx-auto grid w-full max-w-2xl gap-6 p-4"><h1 className="font-display text-2xl">{result.view.title}</h1><StepCompletion searchId={searchId} view={result.view} /></main>;
  }
  return <ComponentsGallery />;
}
