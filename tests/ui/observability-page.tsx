import { notFound } from "next/navigation";
import { privateFixtureError } from "@/tests/ui/observability-error";
import { ObservabilityFixture } from "@/tests/ui/observability-client";
export const dynamic = "force-dynamic";
export default async function ObservabilityPage({ searchParams }: { searchParams: Promise<{ failure?: string }> }) {
  if (process.env.E2E !== "1" || process.env.VERCEL_ENV !== undefined) notFound();
  if ((await searchParams).failure === "server") throw privateFixtureError();
  return <ObservabilityFixture />;
}
