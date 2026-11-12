import "server-only";
import type { PropertyFactsDeps } from "@/lib/property-facts/resolve-home";

// Resolve before a save: a rejected local-only fixture configuration cannot commit a home.
export async function propertyFactsDeps(): Promise<PropertyFactsDeps> {
  if (process.env.E2E !== "1") return {};
  const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const local = (value: string | undefined, protocols: readonly string[]) => {
    try {
      const url = new URL(value ?? "");
      return protocols.includes(url.protocol) && loopback.has(url.hostname) && !url.searchParams.has("host") && !url.searchParams.has("hostaddr");
    } catch { return false; }
  };
  if (process.env.VERCEL_ENV !== undefined || !local(process.env.DATABASE_URL, ["postgres:", "postgresql:"]) || !local(process.env.BETTER_AUTH_URL, ["http:", "https:"])) throw new Error("local_e2e_only");
  const { e2ePropertyFactsFetch } = await import("./e2e-property-facts-fetch");
  return { fetchImpl: e2ePropertyFactsFetch };
}
