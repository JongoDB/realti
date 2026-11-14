import { parseEnv } from "./env-schema";

// Library tools (including Playwright seeding) run outside Next's server-only loader.
export function getEnv() {
  return parseEnv(process.env);
}
