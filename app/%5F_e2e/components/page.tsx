import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ComponentsGallery } from "./gallery";

// Served at /__e2e/components, like /__e2e/primitives: "%5F" is an escaped "_", since a folder
// starting with "_" is private and never routed. It shows every shared home component in every
// state, for Playwright, screenshots, and axe. Without E2E=1 (production included) it is a 404.
export const metadata: Metadata = { title: "Components gallery" };

export default async function Page() {
  // Read the flag per request, so a build made without it can't bake in either answer.
  await connection();
  if (process.env.E2E !== "1") notFound();
  return <ComponentsGallery />;
}
