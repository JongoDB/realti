import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

const mobile = resolve(__dirname, '..');
const shared = resolve(mobile, '../lib');
const forbidden = /^(?:server-only(?:\/|$)|next(?:\/|$)|drizzle-orm(?:\/|$)|pg(?:\/|$))/;
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : /\.[jt]sx?$/.test(path) && !/\.test\./.test(path) ? [path] : [];
  });
}

function graphViolations(entries: string[], read = (path: string) => readFileSync(path, 'utf8')) {
  const seen = new Set<string>();
  const violations: string[] = [];
  function visit(path: string, chain: string[]) {
    if (seen.has(path)) return;
    seen.add(path);
    if (path.startsWith(resolve(shared, 'db') + '/') || path === resolve(shared, 'db.ts')) {
      violations.push([...chain, path].join(' -> '));
      return;
    }
    // Erase type-only edges. lib/errors.ts intentionally imports server types;
    // they never enter Metro's runtime module graph.
    const js = ts.transpileModule(read(path), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText;
    const source = ts.createSourceFile(path, js, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    function dependency(name: string) {
      const trace = [...chain, relative(mobile, path), name];
      if (forbidden.test(name)) { violations.push(trace.join(' -> ')); return; }
      if (!name.startsWith('.') && !name.startsWith('@/')) return;
      const base = name.startsWith('@/') ? resolve(mobile, name.slice(2)) : resolve(dirname(path), name);
      const next = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')].find(candidate => existsSync(candidate) && !readdirSafe(candidate));
      if (!next) throw new Error(`Unresolved native source import: ${trace.join(' -> ')}`);
      if (path.startsWith(resolve(mobile, 'src') + '/') && next.startsWith(shared + '/')) {
        const entry = relative(shared, next);
        if (!/^(?:copy\.ts|copy\/|errors\.ts|native\/|api\/v1\/)/.test(entry)) violations.push(trace.join(' -> '));
      }
      visit(next, trace);
    }
    function scan(node: ts.Node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) dependency(node.moduleSpecifier.text);
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require') && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) dependency(node.arguments[0].text);
      ts.forEachChild(node, scan);
    }
    scan(source);
  }
  entries.forEach(entry => visit(entry, []));
  return violations;
}
function readdirSafe(path: string) {
  try { readdirSync(path); return true; } catch { return false; }
}

describe('docs/specs/native-apps.md', () => {
  it('keeps the application and shared runtime module graph free of server modules', () => {
    expect(graphViolations(files(resolve(mobile, 'src')))).toEqual([]);
  });

  it.each(['server-only', 'next/headers', 'drizzle-orm', 'pg'])('detects a transitive %s import', name => {
    const entry = resolve(mobile, 'src/shell/navigation-policy.ts');
    expect(graphViolations([entry], path => path === entry ? "export * from './paths'" : `import '${name}';`)).not.toEqual([]);
  });

  it('detects a transitive lib/db edge', () => {
    const entry = resolve(mobile, 'src/shell/navigation-policy.ts');
    expect(graphViolations([entry], path => path === entry ? "export * from './paths'" : "export * from '../../../lib/db/client'" )).not.toEqual([]);
  });
});
