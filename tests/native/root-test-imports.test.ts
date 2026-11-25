import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mobileTestImports } from "../helpers/root-test-imports";

describe("docs/specs/native-apps.md · RLT-155 root test isolation", () => {
  it("names every root test that imports mobile and would require the app install", () => {
    expect(mobileTestImports(resolve(import.meta.dirname, "../..")), "Root tests must import shared lib modules instead of mobile/").toEqual([]);
  });

  it("detects import, export, require, type and Vitest loader dependencies without treating comments or strings as imports", () => {
    const root = mkdtempSync(join(tmpdir(), "realti-root-imports-"));
    try {
      mkdirSync(join(root, "tests/nested"), { recursive: true });
      writeFileSync(join(root, "tests/nested/leak.test.ts"), `
import { x } from "../../mobile/src/x";
export * from "@/mobile/src/x";
const dynamic = import("../../mobile/src/dynamic");
const required = require("../../mobile/src/required");
type T = import("../../mobile/src/types").T;
const actual = vi.importActual("../../mobile/src/actual");
const mocked = vi.importMock("../../mobile/src/mocked");
const template = import(\`../../mobile/src/template\`);
`);
      writeFileSync(join(root, "tests/allowed.test.ts"), `
import { x } from "../lib/native/x";
// import { ignored } from "../mobile/not-real";
const example = 'import { ignored } from "../mobile/not-real";';
`);
      expect(mobileTestImports(root).sort()).toEqual([
        "tests/nested/leak.test.ts: ../../mobile/src/x",
        "tests/nested/leak.test.ts: @/mobile/src/x",
        "tests/nested/leak.test.ts: ../../mobile/src/dynamic",
        "tests/nested/leak.test.ts: ../../mobile/src/required",
        "tests/nested/leak.test.ts: ../../mobile/src/types",
        "tests/nested/leak.test.ts: ../../mobile/src/actual",
        "tests/nested/leak.test.ts: ../../mobile/src/mocked",
        "tests/nested/leak.test.ts: ../../mobile/src/template",
      ].sort());
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
