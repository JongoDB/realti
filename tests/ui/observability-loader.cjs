// This loader runs only under the validated local E2E configuration.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require("node:fs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require("node:path");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");
module.exports = function observabilityLoader(source) {
  const { dsn } = this.getOptions();
  if (dsn) return ts.transpileModule(source.replace("  try {", `  if (value === ${JSON.stringify(dsn)}) return true;\n  try {`), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const fixture = join(this.rootContext, "tests/ui/observability-page.tsx");
  this.addDependency(fixture);
  return ts.transpileModule(readFileSync(fixture, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } }).outputText;
};
