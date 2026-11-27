import "server-only";

// Match the browser action's recorded listing transport. Production never
// imports test pages, and no request may choose its own transport.
export async function listingFetch(): Promise<typeof fetch | undefined> {
  if (process.env.E2E !== "1") return undefined;
  const { e2eListingFetch } = await import("../../../app/s/[searchId]/homes/e2e-listing-fetch");
  return e2eListingFetch as typeof fetch;
}
