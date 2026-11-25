import { matchesGlob, relative, sep } from "node:path";
import { configDefaults } from "vitest/config";

export const networkGuardScratchGlob = "tests/tmp-network-guard-*/**";
export const rootTestExcludes = [...configDefaults.exclude, "tests/concurrency/**", networkGuardScratchGlob];

export function excludedFromRootTests(root: string, file: string, directory: boolean): boolean {
  const path = relative(root, file).split(sep).join("/") + (directory ? "/" : "");
  return rootTestExcludes.some(pattern => matchesGlob(path, pattern));
}
