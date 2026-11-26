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
    // Bypass Vitest's server-only alias and inherited Node loader/condition flags.
    env: childEnv,
  });
}

describe("docs/specs/ci-hardening.md · RLT-162 receipt import boundary", () => {
  it("rejects the public receipt entry outside the server loader", async () => {
    await expect(child('import("./lib/homes/listing-receipt.ts").then(() => console.log("public receipt imported"))'))
      .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("This module cannot be imported from a Client Component module") });
  });

  it("lets plain fixture tools issue and verify receipts through the core without printing them", async () => {
    const result = await child(`
      import("./lib/homes/listing-receipt-core.ts").then(module => {
        const { issueListingReceipt, listingReceiptFields } = module.default ?? module;
        const binding = { actorId: "fixture-actor", searchId: "fixture-search", canonicalUrl: "https://example.com/fixture-home" };
        const facts = { priceCents: 25000000, garage: false };
        const secret = "receipt-boundary-fixture-secret";
        const now = 1800000000000;
        const receipt = issueListingReceipt({ ...binding, facts }, secret, now);
        const fields = listingReceiptFields(receipt, binding, facts, [], secret, now);
        if (fields.size !== 2 || !fields.has("priceCents") || !fields.has("garage")) throw new Error("receipt core round-trip failed");
        console.log("receipt core ready");
      });
    `);
    expect(result.stdout.trim()).toBe("receipt core ready");
  });
});
