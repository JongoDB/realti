import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { localNodeEnv } from "../helpers/local-node-env.mjs";

describe("docs/specs/native-apps.md — 99b import boundary", () => {
  it("loads shared schemas outside the server while refusing the server-only reader", () => {
    // A fresh Node process does not use Vitest's server-only alias or database
    // fixtures. The schema graph must stay usable by the future native client.
    const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import assert from 'node:assert/strict';
      const schemas = await import('./lib/api/v1/searches.ts');
      assert.equal(schemas.createSearchRequestSchema.safeParse({name:'My search'}).success, true);
      assert.equal(schemas.searchesListResponseSchema.safeParse({ok:false,code:'future_code'}).success, true);
      await assert.rejects(import('./lib/api/v1/searches-list.ts'), /cannot be imported from a Client Component/);
      console.log('schemas-client-safe; reader-server-only');
    `], { encoding: "utf8", env: localNodeEnv({ ...process.env, NODE_ENV: undefined }) as NodeJS.ProcessEnv });
    expect(child.status, child.stderr).toBe(0);
    expect(child.stdout.trim()).toBe("schemas-client-safe; reader-server-only");
  });
});
