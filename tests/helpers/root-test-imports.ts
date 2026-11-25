import { readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { excludedFromRootTests } from "./test-discovery.mts";

function missing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function directoryEntries(directory: string) {
  try { return readdirSync(directory, { withFileTypes: true }); }
  catch (error) { if (missing(error)) return []; throw error; }
}

function sourceFiles(root: string, directory: string): string[] {
  return directoryEntries(directory).flatMap(entry => {
    const file = resolve(directory, entry.name);
    if (excludedFromRootTests(root, file, entry.isDirectory())) return [];
    return entry.isDirectory() ? sourceFiles(root, file) : /\.[cm]?[jt]sx?$/.test(entry.name) ? [file] : [];
  });
}

/** Root tests must be runnable with the root install alone. Never load app files. */
export function mobileTestImports(root: string): string[] {
  const mobile = resolve(root, "mobile");
  return sourceFiles(root, resolve(root, "tests")).flatMap(file => {
    let text: string;
    try { text = readFileSync(file, "utf8"); }
    catch (error) { if (missing(error)) return []; throw error; }
    const dependencies = ts.preProcessFile(text, true, true).importedFiles.map(({ fileName }) => fileName);
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function scanLoaders(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const loader = node.expression;
        const loadsModule = loader.kind === ts.SyntaxKind.ImportKeyword ||
          ts.isIdentifier(loader) && loader.text === "require" ||
          ts.isPropertyAccessExpression(loader) && ["importActual", "importMock", "require"].includes(loader.name.text);
        const argument = node.arguments[0];
        if (loadsModule && argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) dependencies.push(argument.text);
      }
      ts.forEachChild(node, scanLoaders);
    }
    scanLoaders(source);
    return [...new Set(dependencies)].flatMap(fileName => {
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
