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

async function buildSnapshot(path) {
  try {
    await access(path);
    return path;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const client = new PGlite();
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await migrate(drizzle(client), { migrationsFolder });
    // Under CPU load, gzip costs more than the disk space it saves here.
    const data = await client.dumpDataDir("none");
    await writeFile(temporary, new Uint8Array(await data.arrayBuffer()));
    await rename(temporary, path);
    return path;
  } finally {
    await client.close();
    await rm(temporary, { force: true });
  }
}

export async function prepareDatabaseSnapshot() {
  const key = snapshotKey();
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const directory = join(root, "node_modules/.cache/realti-pglite");
      await mkdir(directory, { recursive: true });
      return buildSnapshot(join(directory, `${key}.tar`));
    })().catch(error => { pending.delete(key); throw error; }));
  }
  return pending.get(key);
}

export async function createTestDatabase() {
  const path = await prepareDatabaseSnapshot();
  const client = new PGlite({ loadDataDir: new Blob([await readFile(path)]) });
  await client.waitReady;
  return client;
}
