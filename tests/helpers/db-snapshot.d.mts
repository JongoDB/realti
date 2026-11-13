import type { PGlite } from "@electric-sql/pglite";

export function snapshotKey(folder?: string, versions?: { pglite: string; drizzle: string }): string;
export function prepareDatabaseSnapshot(): Promise<string>;
export function prepareHistoricalSnapshots(before: string[]): Promise<void>;
export function schemaMigrationBoundaries(folder?: string): string[];
export function pruneSnapshotCache(directory?: string, key?: string, now?: number): Promise<void>;
export function openSnapshot(path: string, rebuild: () => Promise<void>): Promise<PGlite>;
export function createTestDatabase(options?: { before?: string }): Promise<PGlite>;
