import { parseEnv } from "../../lib/env-schema";

// Notification policy fixtures exercise deployed sender flags while injecting a
// local DB and memory transport. Mock only this infrastructure boundary; the
// policy still sees the original process flags. Hardening tests use the real accessor.
export function getEnv() {
  return parseEnv({ ...process.env, VERCEL: undefined, VERCEL_ENV: undefined });
}
