import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { access, mkdir, open, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrationsFolder = join(root, "drizzle");
const cacheDirectory = join(root, "node_modules/.cache/realti-pglite");
const dependencyVersions = {
  pglite: JSON.parse(readFileSync(join(root, "node_modules/@electric-sql/pglite/package.json"), "utf8")).version,
  drizzle: JSON.parse(readFileSync(join(root, "node_modules/drizzle-orm/package.json"), "utf8")).version,
};
const pending = new Map();

// Include file names as well as bytes: additions, removals, journal edits and
// edits to existing SQL all invalidate a fixture. Never key by mtime or branch.
export function snapshotKey(folder = migrationsFolder, versions = dependencyVersions) {
  const hash = createHash("sha256");
  hash.update(JSON.stringify([versions.pglite, versions.drizzle]));
  hash.update(readFileSync(new URL(import.meta.url)));
  function visit(directory, relative = "") {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = join(relative, entry.name);
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path, name);
      else {
        const bytes = readFileSync(path);
        hash.update(JSON.stringify([name, bytes.length]));
        hash.update(bytes);
      }
    }
  }
  visit(folder);
  return hash.digest("hex");
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

async function saveSnapshot(client, path) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    // Under CPU load, gzip costs more than the disk space it saves here.
    const data = await client.dumpDataDir("none");
    const file = await open(temporary, "wx");
    try {
      await file.writeFile(new Uint8Array(await data.arrayBuffer()));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function buildSnapshot(path) {
  if (await exists(path)) return path;
  const client = new PGlite();
  try {
    await migrate(drizzle(client), { migrationsFolder });
    await saveSnapshot(client, path);
    return path;
  } finally {
    await client.close();
  }
}

export async function prepareDatabaseSnapshot() {
  const key = snapshotKey();
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      await mkdir(cacheDirectory, { recursive: true });
      return buildSnapshot(join(cacheDirectory, `${key}.tar`));
    })().finally(() => { pending.delete(key); }));
  }
  return pending.get(key);
}

function boundary(before) {
  if (!/^\d{4}_/.test(before)) throw new Error("Expected a migration name such as 0014_state_pack_tables.sql");
  return before.slice(0, 4);
}

function historicalPath(key, before) {
  return join(cacheDirectory, `${key}-before-${before}.tar`);
}

// Rollout tests still apply their target migration explicitly. Build their
// shared prerequisites in a single forward pass, outside individual test timers.
export async function prepareHistoricalSnapshots(before) {
  const key = snapshotKey();
  await mkdir(cacheDirectory, { recursive: true });
  const missing = [];
  for (const value of [...new Set(before.map(boundary))].sort()) {
    if (!await exists(historicalPath(key, value))) missing.push(value);
  }
  if (missing.length === 0) return;
  const client = new PGlite();
  try {
    const files = readdirSync(migrationsFolder).filter(name => /^\d{4}_.*\.sql$/.test(name)).sort();
    let applied = 0;
    for (const value of missing) {
      while (applied < files.length && files[applied].slice(0, 4) < value) {
        await client.exec(await readFile(join(migrationsFolder, files[applied++]), "utf8"));
      }
      await saveSnapshot(client, historicalPath(key, value));
    }
  } finally {
    await client.close();
  }
}

// Read literal migration exports without executing owner-run schema scripts.
// The legacy deal boundary and the non-exported property-facts boundary remain explicit.
export function schemaMigrationBoundaries(folder = join(root, "scripts")) {
  const values = new Set(["0000_", "0011_", "0015_"]);
  for (const name of readdirSync(folder).filter(name => /^apply-.*-schema\.ts$/.test(name))) {
    const source = readFileSync(join(folder, name), "utf8");
    for (const match of source.matchAll(/\bexport\s+const\s+migration\s*(?::\s*string\s*)?=\s*["'](\d{4}_[^"']+\.sql)["']/g)) {
      values.add(`${boundary(match[1])}_`);
    }
  }
  return [...values].sort();
}

export async function pruneSnapshotCache(directory = cacheDirectory, key = snapshotKey(), now = Date.now()) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(directory, entry.name);
    if (entry.name.endsWith(".tar") && !entry.name.startsWith(key)) {
      await rm(path, { force: true });
    } else if (entry.name.endsWith(".tmp")) {
      const info = await stat(path).catch(error => {
        if (error.code === "ENOENT") return null; // A concurrent writer published it.
        throw error;
      });
      if (info && now - info.mtimeMs > 3_600_000) await rm(path, { force: true });
    }
  }
}

// A corrupt cache must not poison every later run. Retry the same snapshot
// once after discarding it; a second failure remains visible to the caller.
export async function openSnapshot(path, rebuild) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let client;
    try {
      client = new PGlite({ loadDataDir: new Blob([await readFile(path)]) });
      await client.waitReady;
      return client;
    } catch (error) {
      await client?.close().catch(() => {});
      await rm(path, { force: true });
      if (attempt === 1) throw error;
      await rebuild();
    }
  }
}

export async function createTestDatabase({ before } = {}) {
  const key = snapshotKey();
  const path = before ? historicalPath(key, boundary(before)) : join(cacheDirectory, `${key}.tar`);
  const rebuild = async () => {
    if (before) await prepareHistoricalSnapshots([before]);
    else await prepareDatabaseSnapshot();
  };
  if (!await exists(path)) {
    if (process.env.VITEST) {
      throw new Error(before
        ? "Export migration from its scripts/apply-*-schema.ts, or add the boundary to the explicit list in tests/helpers/db-snapshot.mjs"
        : "Run tests/global-setup.ts before opening test databases");
    }
    await rebuild();
  }
  return openSnapshot(path, rebuild);
}
