import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const root = fileURLToPath(new URL("../../", import.meta.url));
const migrationsFolder = join(root, "drizzle");
const cacheDirectory = join(root, "node_modules/.cache/realti-pglite");
const pgliteVersion = JSON.parse(readFileSync(join(root, "node_modules/@electric-sql/pglite/package.json"), "utf8")).version;
const pending = new Map();

// Include file names as well as bytes: additions, removals, journal edits and
// edits to existing SQL all invalidate a fixture. Never key by mtime or branch.
export function snapshotKey(folder = migrationsFolder) {
  const hash = createHash("sha256");
  hash.update(pgliteVersion);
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
    await writeFile(temporary, new Uint8Array(await data.arrayBuffer()));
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
    })().catch(error => { pending.delete(key); throw error; }));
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

export async function createTestDatabase({ before } = {}) {
  let path;
  if (before) {
    const value = boundary(before);
    path = historicalPath(snapshotKey(), value);
    if (!await exists(path)) await prepareHistoricalSnapshots([before]);
  } else {
    path = await prepareDatabaseSnapshot();
  }
  const client = new PGlite({ loadDataDir: new Blob([await readFile(path)]) });
  await client.waitReady;
  return client;
}
