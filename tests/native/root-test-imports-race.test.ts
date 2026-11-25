import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mobileTestImports } from "../helpers/root-test-imports";

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync), readdirSync: vi.fn(actual.readdirSync) };
});
const actualFs = await vi.importActual<typeof import("node:fs")>("node:fs");

afterEach(() => {
  vi.mocked(fs.readFileSync).mockReset().mockImplementation(actualFs.readFileSync);
  vi.mocked(fs.readdirSync).mockReset().mockImplementation(actualFs.readdirSync);
});

function fixture() {
  const root = fs.mkdtempSync(join(tmpdir(), "realti-import-race-"));
  fs.mkdirSync(join(root, "tests"));
  return root;
}

describe("docs/specs/native-apps.md · RLT-155 scanner races", () => {
  it("ignores the network-guard scratch directories excluded from the root test run", () => {
    const root = fixture();
    try {
      const scratch = join(root, "tests/tmp-network-guard-gone");
      fs.mkdirSync(scratch);
      fs.writeFileSync(join(scratch, "guard.test.ts"), 'import "../../mobile/scratch-only";');
      expect(mobileTestImports(root)).toEqual([]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it("ignores a file removed after listing but before reading", () => {
    const root = fixture();
    const file = join(root, "tests/vanishing.test.ts");
    fs.writeFileSync(file, 'import "../mobile/vanished";');
    vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
      fs.rmSync(file);
      return actualFs.readFileSync(file, "utf8");
    });
    try { expect(mobileTestImports(root)).toEqual([]); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it("ignores a directory removed before listing", () => {
    const root = fixture();
    vi.mocked(fs.readdirSync).mockImplementationOnce(() => {
      fs.rmSync(join(root, "tests"), { recursive: true });
      actualFs.readdirSync(join(root, "tests"), { withFileTypes: true });
      throw new Error("fixture directory unexpectedly exists");
    });
    try { expect(mobileTestImports(root)).toEqual([]); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it.each(["readFileSync", "readdirSync"] as const)("rethrows non-ENOENT errors from %s", operation => {
    const root = fixture();
    fs.writeFileSync(join(root, "tests/denied.test.ts"), "export {};");
    const denied = Object.assign(new Error("fixture permission denied"), { code: "EACCES" });
    vi.mocked(fs[operation]).mockImplementationOnce(() => { throw denied; });
    try { expect(() => mobileTestImports(root)).toThrow(denied); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
