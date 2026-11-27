import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

type Graph = Map<string, string>;
const root = resolve(import.meta.dirname, "../..");
function imports(source: string): { client: boolean; paths: string[] } {
  const file = ts.createSourceFile("module.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const client = file.statements.some(statement => ts.isExpressionStatement(statement)
    && ts.isStringLiteral(statement.expression) && statement.expression.text === "use client");
  const paths: string[] = [];
  const literal = (value: ts.Node | undefined) => {
    if (value && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))) paths.push(value.text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) literal(node.moduleSpecifier);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || ts.isIdentifier(node.expression) && node.expression.text === "require")) literal(node.arguments[0]);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) literal(node.argument.literal);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { client, paths: [...new Set(paths)] };
}
function boundaryViolations(graph: Graph, projectRoot: string): string[][] {
  const parsed = new Map([...graph].map(([id, source]) => [id, imports(source)]));
  const target = (from: string, specifier: string) => {
    const path = specifier.startsWith("@/") ? resolve(projectRoot, specifier.slice(2))
      : specifier.startsWith(".") ? resolve(dirname(from), specifier) : null;
    if (!path) return null;
    const base = /\.[cm]?jsx?$/.test(path) ? path.replace(/\.[cm]?jsx?$/, "") : path;
    return [path, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.cts`, join(path, "index.ts"), join(path, "index.tsx")]
      .find(candidate => graph.has(candidate)) ?? null;
  };
  const violations: string[][] = [];
  for (const [entry, descriptor] of parsed) {
    if (!entry.startsWith(join(projectRoot, "app") + "/") && !descriptor.client) continue;
    const seen = new Set<string>(), pending = [[entry]];
    while (pending.length) {
      const chain = pending.pop()!, id = chain.at(-1)!;
      if (seen.has(id)) continue; seen.add(id);
      if (id.startsWith(join(projectRoot, "lib/cash-to-close") + "/") && id !== join(projectRoot, "lib/cash-to-close/categories.ts")) {
        violations.push(chain); continue;
      }
      for (const specifier of parsed.get(id)?.paths ?? []) {
        const next = target(id, specifier);
        if (next) pending.push([...chain, next]);
      }
    }
  }
  return violations;
}
function projectGraph(): Graph {
  const graph: Graph = new Map();
  const walk = (directory: string) => {
    if (!existsSync(directory)) return;
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, item.name);
      if (item.isDirectory()) walk(path);
      else if (item.isFile() && /\.(?:ts|tsx|mts|cts)$/.test(item.name)) graph.set(path, readFileSync(path, "utf8"));
    }
  };
  for (const directory of ["app", "lib", "components", "hooks"]) walk(join(root, directory));
  return graph;
}

describe("docs/specs/cash-to-close.md — PR1 has no app or client path to internal calculation", () => {
  it.each([
    ["/fixture/app/page.tsx", 'import "../bridge";', 'export * from "@/lib/cash-to-close/estimate";'],
    ["/fixture/components/client.tsx", '"use client"; import("../bridge");', 'const load = () => require("./lib/cash-to-close/model");'],
    ["/fixture/components/client.tsx", '"use client"; export type { EstimateInput } from "../bridge";', 'export type { EstimateInput } from "./lib/cash-to-close/model";'],
  ])("detects a direct or transitive import/re-export/dynamic/type route from %s", (entry, source, bridge) => {
    const graph: Graph = new Map([[entry, source], ["/fixture/bridge.ts", bridge],
      ["/fixture/lib/cash-to-close/estimate.ts", 'import "server-only";'], ["/fixture/lib/cash-to-close/model.ts", 'import "server-only";']]);
    expect(boundaryViolations(graph, "/fixture").length).toBeGreaterThan(0);
  });
  it("allows categories and an isolated internal calculator, but catches a private import hidden behind categories", () => {
    const graph: Graph = new Map([["/fixture/app/page.tsx", 'import "@/lib/cash-to-close/categories";'],
      ["/fixture/lib/cash-to-close/categories.ts", 'export const keys = ["recording_services"];'],
      ["/fixture/lib/cash-to-close/estimate.ts", 'import "server-only";']]);
    expect(boundaryViolations(graph, "/fixture")).toEqual([]);
    graph.set("/fixture/lib/cash-to-close/categories.ts", 'export * from "./estimate";');
    expect(boundaryViolations(graph, "/fixture")[0]).toEqual(["/fixture/app/page.tsx", "/fixture/lib/cash-to-close/categories.ts", "/fixture/lib/cash-to-close/estimate.ts"]);
  });
  it("the real project exposes only the unchanged client-safe category list to app/client graphs", () => {
    const graph = projectGraph();
    expect(boundaryViolations(graph, root)).toEqual([]);
    for (const fileName of ["model.ts", "estimate.ts", "loan-estimate.ts", "rules.ts", "payers.ts"]) {
      const source = graph.get(join(root, "lib/cash-to-close", fileName));
      expect(source).toContain('import "server-only";');
      const header = (source ?? "").replace(/\/\/\s*/g, " ").replace(/\s+/g, " ");
      expect(header).toMatch(/Internal calculation for already-authorized server input[.;] [Nn]o user path calls this module until RLT-48 PR2\./);
    }
  });
});
