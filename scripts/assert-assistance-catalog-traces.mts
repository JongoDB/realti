import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const knownReaders = ["s/[searchId]/plan/page", "s/[searchId]/plan/steps/[stepId]/page", "admin/state-rules/page", "api/cron/state-rules/route"];
type Trace = { route: string; files: string[]; hasCatalogMarker: boolean };
const slash = (path: string) => path.split(sep).join("/");
const catalogPath = (path: string) => /(?:^|\/)data\/assistance-programs\/[^/]+\.json$/.test(path);

// Pure policy: discover future consumers as well as checking today's required
// surfaces. A reader must carry the entire optional state-catalog directory.
export function evaluateAssistanceCatalogTraces({ catalogs, traces, requiredRoutes = knownReaders }: {
  catalogs: string[]; traces: Trace[]; requiredRoutes?: readonly string[];
}) {
  if (!catalogs.length) throw new Error("No current assistance catalogs found");
  const readers = traces.filter(trace => trace.hasCatalogMarker || trace.files.some(catalogPath));
  for (const route of requiredRoutes) {
    if (!readers.some(trace => trace.route === route)) throw new Error(`Missing assistance reader trace: ${route}`);
  }
  const missing = readers.flatMap(trace => catalogs.filter(path => !trace.files.includes(path)).map(path => `${trace.route}: ${path}`));
  if (missing.length) throw new Error(`Assistance catalogs missing from route traces: ${missing.join("; ")}`);
  return { catalogs, readerRoutes: readers.map(trace => trace.route) };
}

export async function assertAssistanceCatalogTraces({ root = process.cwd(), buildDir = ".next" }: { root?: string; buildDir?: string } = {}) {
  const project = resolve(root), build = resolve(project, buildDir), app = join(build, "server", "app");
  const catalogs = (await readdir(join(project, "data", "assistance-programs"))).filter(name => name.endsWith(".json")).sort()
    .map(name => `data/assistance-programs/${name}`);
  const manifests = (await readdir(app, { recursive: true })).filter(path => /(?:^|\/)(?:page|route)\.js\.nft\.json$/.test(slash(path))).sort();
  const chunkText = new Map<string, Promise<string>>();
  const readChunk = (path: string) => {
    let body = chunkText.get(path);
    if (!body) {
      body = readFile(path, "utf8").catch(() => { throw new Error(`Missing traced chunk: ${slash(relative(project, path))}`); });
      chunkText.set(path, body);
    }
    return body;
  };
  const traces: Trace[] = [];
  for (const manifest of manifests) {
    const path = join(app, manifest), route = slash(manifest).replace(/\.js\.nft\.json$/, "");
    let parsed: unknown;
    try { parsed = JSON.parse(await readFile(path, "utf8")); } catch { throw new Error(`invalid trace: ${route}`); }
    if (!parsed || typeof parsed !== "object" || !("files" in parsed) || !Array.isArray(parsed.files) || parsed.files.some(file => typeof file !== "string")) throw new Error(`invalid trace: ${route}`);
    const absoluteFiles = (parsed.files as string[]).map(file => resolve(dirname(path), file));
    let hasCatalogMarker = false;
    // NFT files list dependencies, not necessarily their own route entry.
    // Inlined catalog readers must be detected in that entry too.
    const chunks = new Set([path.replace(/\.nft\.json$/, ""), ...absoluteFiles.filter(file => /\.(?:js|mjs|cjs)$/.test(file))]);
    for (const file of chunks) {
      if ((await readChunk(file)).includes("assistance_catalog_size")) hasCatalogMarker = true;
    }
    traces.push({ route, files: absoluteFiles.map(file => slash(relative(project, file))), hasCatalogMarker });
  }
  return evaluateAssistanceCatalogTraces({ catalogs, traces });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  assertAssistanceCatalogTraces().then(result => {
    process.stdout.write(`Assistance catalogs traced: ${result.catalogs.length} catalogs in ${result.readerRoutes.length} routes\n`);
  }).catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : "Assistance catalog trace check failed"}\n`);
    process.exitCode = 1;
  });
}
