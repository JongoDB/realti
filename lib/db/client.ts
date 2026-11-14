import { getEnv } from "../env-runtime";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

let testDb: AppDatabase | null = null;
let prodDb: AppDatabase | null = null;

export function setTestDb(db: AppDatabase | null) {
  testDb = db;
}

export function getDb(): AppDatabase {
  const env = getEnv();
  if (testDb) {
    if (env.VERCEL_ENV !== undefined) throw new Error("VERCEL_ENV: injected database is local only");
    return testDb;
  }
  if (!prodDb) {
    const url = env.DATABASE_URL;
    const pool = new Pool({ connectionString: url });
    prodDb = drizzlePg(pool, { schema });
  }
  return prodDb;
}
