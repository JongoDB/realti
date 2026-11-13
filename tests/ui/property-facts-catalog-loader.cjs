// Build-only transpilation: no test module is imported by or bundled into the app.
// Activation comes from the production catalog; local fixture transports supply responses.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");
module.exports = function propertyFactsCatalogFixture(source) {
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
};
