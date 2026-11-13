import type { PGlite } from "@electric-sql/pglite";

export function snapshotKey(folder?: string): string;
export function prepareDatabaseSnapshot(): Promise<string>;
export function createTestDatabase(): Promise<PGlite>;
