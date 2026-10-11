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
  if (testDb) return testDb;
  if (!prodDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({ connectionString: url });
    prodDb = drizzlePg(pool, { schema });
  }
  return prodDb;
}
