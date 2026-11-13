import type { PGlite } from "@electric-sql/pglite";

export function snapshotKey(folder?: string): string;
export function prepareDatabaseSnapshot(): Promise<string>;
export function prepareHistoricalSnapshots(before: string[]): Promise<void>;
export function createTestDatabase(options?: { before?: string }): Promise<PGlite>;
