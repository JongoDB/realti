import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

const run = promisify(execFile);
const cwd = fileURLToPath(new URL("../../", import.meta.url));
function probe(name: string, removeMarker: boolean) {
  // Stub dependencies in child memory so a transitive server marker cannot
  // accidentally stand in for the entry module's own protection.
  const source = `
    const Module = require("node:module");
    const { readFileSync } = require("node:fs");
    const { resolve } = require("node:path");
    const { transformSync } = require("esbuild");
    const root = resolve(".");
    const target = resolve(${JSON.stringify(`lib/api/v1/${name}.ts`)});
    const original = Module._extensions[".ts"];
    Module._extensions[".ts"] = (module, filename) => {
      if (filename === target) {
        let text = readFileSync(filename, "utf8");
        if (${removeMarker}) text = text.replace('import "server-only";', "");
        return module._compile(transformSync(text, { loader: "ts", format: "cjs" }).code, filename);
      }
      if (filename.startsWith(root + "/") && !filename.includes("/node_modules/")) return module._compile("module.exports = {}", filename);
      return original(module, filename);
    };
    require(target);
    console.log("entry imported");
  `;
  const env: NodeJS.ProcessEnv = { ...localNodeEnv() };
  Reflect.deleteProperty(env, "NODE_ENV");
  Reflect.deleteProperty(env, "NODE_OPTIONS");
  return run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", source], { cwd, env, encoding: "utf8" });
}

describe("docs/specs/native-apps.md — 99c server-only entry boundaries", () => {
  it.each(["home-detail-read", "home-detail-admission", "home-facts-check"])("%s rejects client import through its own marker", async name => {
    await expect(probe(name, false)).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("This module cannot be imported from a Client Component module"),
    });
    expect((await probe(name, true)).stdout.trim()).toBe("entry imported");
  });
});
