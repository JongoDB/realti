// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require("node:fs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require("node:path");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");

module.exports = function requestPolicy() {
  const fixture = join(this.rootContext, "tests/ui/request-policy-page.tsx");
  this.addDependency(fixture);
  return ts.transpileModule(readFileSync(fixture, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
};
