import { readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = resolve(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : /\.[cm]?[jt]sx?$/.test(entry.name) ? [file] : [];
  });
}

/** Root tests must be runnable with the root install alone. Never load app files. */
export function mobileTestImports(root: string): string[] {
  const mobile = resolve(root, "mobile");
  return sourceFiles(resolve(root, "tests")).flatMap(file => {
    const dependencies = ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles;
    return dependencies.flatMap(({ fileName }) => {
      const name = fileName.replaceAll("\\", "/");
      let target: string;
      if (name.startsWith("@/")) target = resolve(root, name.slice(2));
      else if (name.startsWith(".")) target = resolve(dirname(file), name);
      else if (isAbsolute(name)) target = resolve(name);
      else if (name.startsWith("file:")) target = fileURLToPath(name);
      else if (name === "mobile" || name.startsWith("mobile/")) target = resolve(root, name);
      else return [];
      return target === mobile || target.startsWith(mobile + sep) ? [`${relative(root, file)}: ${fileName}`] : [];
    });
  });
}
