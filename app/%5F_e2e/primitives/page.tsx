import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PrimitivesHarness } from "./harness";

// Served at /__e2e/primitives: "%5F" is an escaped "_", since a folder starting with "_" is
// private and never routed. It exists only for Playwright, whose dev server sets E2E=1
// (playwright.config.ts). Everywhere else, production included, it is a 404.
export const metadata: Metadata = { title: "Primitives harness" };

export default async function Page() {
  // Read the flag per request, so a build made without it can't bake in either answer.
  await connection();
  if (process.env.E2E !== "1") notFound();
  return <PrimitivesHarness />;
}
