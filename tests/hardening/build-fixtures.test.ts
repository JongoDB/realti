import { createRequire } from "node:module";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("docs/specs/ci-hardening.md · RLT-28 build-time mail fixture isolation", () => {
  it("ordinary production instrumentation bundles contain no test fixtures", async () => {
    vi.stubEnv("E2E", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("NODE_ENV", "production");
    const { default: config } = await import("../../next.config");
    expect(config.turbopack?.rules?.["local-mailer.ts"]).toBeUndefined();
    const result = await build({ entryPoints: ["instrumentation.ts"], bundle: true, packages: "external", platform: "node", format: "esm", write: false, metafile: true, logLevel: "silent" });
    expect(Object.keys(result.metafile!.inputs).filter(file => file.startsWith("tests/"))).toEqual([]);
    expect(result.outputFiles[0].text).not.toContain("fixture_mail_failure");
  });

  it("only local E2E builds compile the explicit failing mail fixture", async () => {
    vi.stubEnv("E2E", "1");
    vi.stubEnv("VERCEL_ENV", undefined);
    const { default: config } = await import("../../next.config");
    const rule = config.turbopack?.rules?.["local-mailer.ts"];
    expect(rule).toEqual({
      condition: { all: [{ not: "foreign" }, { path: expect.any(RegExp) }] },
      loaders: ["./tests/ui/local-mailer-loader.cjs"], as: "*.js",
    });
    const matcher = (rule as { condition: { all: [unknown, { path: RegExp }] } }).condition.all[1].path;
    expect(matcher.test("lib/email/local-mailer.ts")).toBe(true);
    expect(matcher.test("lib/other/local-mailer.ts")).toBe(false);
    const loader = require(path.resolve("tests/ui/local-mailer-loader.cjs")) as (source: string) => string;
    const result = await build({
      entryPoints: ["instrumentation.ts"], bundle: true, packages: "external", platform: "node", format: "esm", write: false, metafile: true, logLevel: "silent",
      plugins: [{ name: "next-local-mailer-rule", setup(builder) {
        builder.onLoad({ filter: /lib\/email\/local-mailer\.ts$/ }, async args => ({ contents: loader(await readFile(args.path, "utf8")), loader: "js", resolveDir: path.dirname(args.path) }));
      } }],
    });
    expect(Object.keys(result.metafile!.inputs)).toContain("tests/ui/mailer.ts");
    expect(result.outputFiles[0].text).toContain("fixture_mail_failure");
  });
});
