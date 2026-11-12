// Select only at the server boundary, exactly like listingFetch. No client flag or test route.
export async function censusFetch(): Promise<typeof fetch | undefined> {
  if (process.env.E2E !== "1") return undefined;
  const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const local = (value: string | undefined, protocols: readonly string[]) => {
    try {
      const url = new URL(value ?? "");
      // PostgreSQL query host overrides take precedence over the URL authority.
      return protocols.includes(url.protocol) && loopback.has(url.hostname) && !url.searchParams.has("host") && !url.searchParams.has("hostaddr");
    } catch { return false; }
  };
  if (process.env.VERCEL_ENV !== undefined || !local(process.env.DATABASE_URL, ["postgres:", "postgresql:"]) || !local(process.env.BETTER_AUTH_URL, ["http:", "https:"])) {
    throw new Error("local_e2e_only");
  }
  const { e2eCensusFetch } = await import("./e2e-census-fetch");
  return e2eCensusFetch;
}
