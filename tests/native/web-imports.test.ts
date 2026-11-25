import { resolve } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const eslint = new ESLint({ cwd: root });

describe("docs/specs/native-apps.md · RLT-155 web import boundary", () => {
  it.each([
    ["lib/import-fixture.ts", 'export { safeCallbackPath } from "../mobile/src/shell/paths";'],
    ["app/import-fixture.ts", 'import { safeCallbackPath } from "../mobile/src/shell/paths"; void safeCallbackPath;'],
    ["components/import-fixture.tsx", 'export * from "@/mobile/src/shell/paths";'],
  ])("blocks mobile imports or re-exports in %s", async (file, code) => {
    const results = await eslint.lintText(code, { filePath: resolve(root, file) });
    expect(results.flatMap(result => result.messages).some(message => message.ruleId === "no-restricted-imports" && message.severity === 2)).toBe(true);
  });

  it.each(['"../mobile/src/shell/paths"', '`../mobile/src/shell/paths`'])("blocks a dynamic mobile import through a web module: %s", async source => {
    const results = await eslint.lintText(`export const load = () => import(${source});`, { filePath: resolve(root, "lib/import-fixture.ts") });
    expect(results.flatMap(result => result.messages).some(message => message.ruleId === "no-restricted-syntax" && message.severity === 2)).toBe(true);
  });

  it("allows the pure shared native module", async () => {
    const results = await eslint.lintText('export { safeCallbackPath } from "./native/callback-path";', { filePath: resolve(root, "lib/import-fixture.ts") });
    expect(results.flatMap(result => result.messages).filter(message => message.severity === 2)).toEqual([]);
  });
});
