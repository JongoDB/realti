import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertAssistanceCatalogTraces } from "../../scripts/assert-assistance-catalog-traces.mts";

const required = ["s/[searchId]/plan/page", "s/[searchId]/plan/steps/[stepId]/page", "admin/state-rules/page", "api/cron/state-rules/route"];
const temporaryRoots: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "realti-assistance-traces-"));
  temporaryRoots.push(root);
  async function put(path: string, value: string) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), value);
  }
  const catalogs = ["MD", "NC", "PA"].map(state => `data/assistance-programs/${state}.json`);
  for (const path of catalogs) await put(path, "{}");
  const marker = ".next/server/chunks/assistance.js";
  await put(marker, 'throw new Error("assistance_catalog_size")');
  async function trace(route: string, files = [marker, ...catalogs]) {
    const path = `.next/server/app/${route}.js.nft.json`;
    await put(path.replace(/\.nft\.json$/, ""), "export const entry = true;");
    await put(path, JSON.stringify({ version: 1, files: files.map(file => relative(dirname(join(root, path)), join(root, file))) }));
    return path;
  }
  for (const route of required) await trace(route);
  return { root, put, trace, catalogs, marker };
}
afterEach(async () => { await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe("docs/specs/cash-to-close.md · RLT-169 assistance production traces", () => {
  it("rejects a missing catalog in a real route NFT even when its assistance loader chunk is present", async () => {
    const f = await fixture();
    await f.trace(required[0], [f.marker, ...f.catalogs.filter(path => !path.endsWith("/PA.json"))]);
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/s\/\[searchId\]\/plan\/page.*PA\.json/);
  });

  it("accepts every current catalog for Plan, admin and cron readers and ignores unrelated routes", async () => {
    const f = await fixture();
    await f.put(".next/server/chunks/unrelated.js", "export const unrelated = true;");
    await f.trace("login/page", [".next/server/chunks/unrelated.js"]);
    const result = await assertAssistanceCatalogTraces({ root: f.root });
    expect(result.catalogs).toEqual(f.catalogs);
    expect(result.readerRoutes).toHaveLength(4);
    expect(result.readerRoutes.some(route => route.includes("login"))).toBe(false);
  });

  it("discovers a future marker-bearing route and rejects an omitted catalog", async () => {
    const f = await fixture();
    await f.trace("future/route", [f.marker]);
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/future\/route.*MD\.json/);
  });

  it("discovers an assistance reader inlined in the route entry when its NFT lists no loader chunk", async () => {
    const f = await fixture();
    const unrelated = ".next/server/chunks/unrelated.js";
    await f.put(unrelated, "export const unrelated = true;");
    await f.trace("future/route", [unrelated]);
    await f.put(".next/server/app/future/route.js", 'throw new Error("assistance_catalog_size")');
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/future\/route.*MD\.json/);
  });

  it("recognizes catalog dependencies even without the marker string", async () => {
    const f = await fixture();
    await f.trace("other/page", [f.catalogs[0]]);
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/other\/page.*NC\.json/);
  });

  it("requires known Plan and owner routes rather than passing an empty or unrecognized trace set", async () => {
    const f = await fixture();
    await rm(join(f.root, `.next/server/app/${required[1]}.js.nft.json`));
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/plan\/steps\/\[stepId\]\/page/);
  });

  it("requires the cron reader used by recrawl AI policy even when Plan and admin traces are complete", async () => {
    const f = await fixture();
    await rm(join(f.root, ".next/server/app/api/cron/state-rules/route.js.nft.json"));
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/api\/cron\/state-rules\/route/);
  });

  it("requires newly added catalogs too and checks the referenced files actually exist", async () => {
    const f = await fixture();
    await f.put("data/assistance-programs/ZZ.json", "{}");
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/ZZ\.json/);
    await rm(join(f.root, "data/assistance-programs/ZZ.json"));
    await rm(join(f.root, f.marker));
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/assistance\.js/);
  });

  it("fails closed for malformed trace input", async () => {
    const f = await fixture();
    const path = `.next/server/app/${required[0]}.js.nft.json`;
    const before = await readFile(join(f.root, path), "utf8");
    expect(JSON.parse(before).files).not.toHaveLength(0);
    await f.put(path, JSON.stringify({ version: 1, files: [42] }));
    await expect(assertAssistanceCatalogTraces({ root: f.root })).rejects.toThrow(/invalid trace/);
  });
});
