import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function isMain(url: string): boolean { return Boolean(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(url)); }
export function explicitDatabaseUrl(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("An explicit DATABASE_URL is required; no .env files are loaded");
  if (!/^postgres(?:ql)?:\/\//.test(url)) throw new Error("DATABASE_URL must be a PostgreSQL URL");
  return url;
}
