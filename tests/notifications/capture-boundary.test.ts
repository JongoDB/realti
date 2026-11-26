import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

describe("docs/specs/notifications.md: one barrier-protected journal writer", () => {
  it("has no direct journal insert outside the shared capture helper", () => {
    function files(directory: string): string[] {
      return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
        ? files(join(directory, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(directory, entry.name)] : []);
    }
    const violations: string[] = [];
    let helpers = 0;
    for (const path of [...files("lib"), ...files("app")]) {
      const text = readFileSync(path, "utf8");
      const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      const aliases = new Set(["searchChanges"]);
      for (const node of source.statements) if (ts.isImportDeclaration(node) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings))
        for (const name of node.importClause.namedBindings.elements) if ((name.propertyName ?? name.name).text === "searchChanges") aliases.add(name.name.text);
      let inserts = 0;
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "insert"
          && node.arguments[0] && ts.isIdentifier(node.arguments[0]) && aliases.has(node.arguments[0].text)) inserts++;
        if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) && /insert\s+into\s+(?:public\.)?"?search_changes\b/i.test(node.text)) inserts++;
        ts.forEachChild(node, visit);
      }
      visit(source);
      if (inserts) { if (path === "lib/notifications/capture.ts") helpers += inserts; else violations.push(path); }
    }
    expect(helpers).toBe(1);
    expect(violations).toEqual([]);
  });
});
