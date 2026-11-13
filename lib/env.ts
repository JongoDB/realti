import "server-only";
import { parseEnv } from "./env-schema";

// Recheck at entry points, including tools that never run Next instrumentation.
export function getEnv() {
  return parseEnv(process.env);
}
