import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

const run = promisify(execFile);
const cwd = fileURLToPath(new URL("../../", import.meta.url));

function child(source: string) {
  const childEnv: NodeJS.ProcessEnv = { ...localNodeEnv(), NODE_ENV: "test" };
  Reflect.deleteProperty(childEnv, "NODE_ENV");
  Reflect.deleteProperty(childEnv, "NODE_OPTIONS");
  return run(process.execPath, ["node_modules/tsx/dist/cli.mjs", "-e", source], {
    cwd,
    env: childEnv,
    encoding: "utf8",
  });
}

describe("docs/specs/native-apps.md · v1 server module boundary", () => {
  it.each(["transport", "homes-list", "read-json"])("rejects an unaliased import of %s outside the server loader", async name => {
    const source = `import(${JSON.stringify(`./lib/api/v1/${name}.ts`)}).then(() => console.log("server module imported"))`;
    await expect(child(source)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("This module cannot be imported from a Client Component module"),
    });
  });

  it.each(["transport", "homes-list", "read-json"])("the %s boundary proof detects removal of its own guard", async name => {
    // Mutate only the target's source in child memory. Do not alias server-only:
    // another module's guard must not mask removal of the target's marker.
    const result = await child(`
      const Module = require("node:module");
      const { readFileSync } = require("node:fs");
      const { resolve } = require("node:path");
      const { transformSync } = require("esbuild");
      const target = resolve(${JSON.stringify(`lib/api/v1/${name}.ts`)});
      const original = Module._extensions[".ts"];
      Module._extensions[".ts"] = (module, filename) => {
        if (filename !== target) return original(module, filename);
        const source = readFileSync(filename, "utf8").replace('import "server-only";', "");
        module._compile(transformSync(source, { loader: "ts", format: "cjs" }).code, filename);
      };
      require(target);
      console.log("unguarded module imported");
    `);
    expect(result.stdout.trim()).toBe("unguarded module imported");
  });
});
