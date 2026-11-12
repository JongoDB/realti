// Select only at the server boundary, exactly like listingFetch. No client flag or test route.
export async function censusFetch(): Promise<typeof fetch | undefined> {
  if (process.env.E2E !== "1") return undefined;
  const { e2eCensusFetch } = await import("./e2e-census-fetch");
  return e2eCensusFetch;
}
