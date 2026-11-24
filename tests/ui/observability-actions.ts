"use server";
import { notFound } from "next/navigation";
import { bestEffortDelete } from "@/lib/photos/complete";
import { createMemoryBlobStore, getBlobStore, setBlobStoreForTests } from "@/lib/photos/blob-store";
import { privateFixtureError, observabilityCanaries } from "./observability-error";

function assertFixture() { if (process.env.E2E !== "1" || process.env.VERCEL_ENV !== undefined) notFound(); }
export async function failObservabilityAction() {
  assertFixture();
  throw privateFixtureError();
}
export async function caughtObservabilityAction() {
  assertFixture();
  const previous = getBlobStore();
  setBlobStoreForTests({ ...createMemoryBlobStore(), async delete() { throw privateFixtureError(); } });
  try {
    const error = privateFixtureError();
    console.warn(...observabilityCanaries, { note: observabilityCanaries[1] }, error);
    console.error("%o", error, { url: error.url, contexts: { form: observabilityCanaries }, breadcrumbs: observabilityCanaries });
    await bestEffortDelete("PRIVATE_DOCUMENT_CANARY");
  } finally { setBlobStoreForTests(previous); }
  return "Operation preserved";
}
