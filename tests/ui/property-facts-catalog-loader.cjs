// Build-only fixture: no test module is imported by or bundled into the app.
// NRI's existing local no_dataset adapter stays offline, but the catalog marks
// it enabled so browser tests can seed pending/successful rows honestly.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");
module.exports = function propertyFactsCatalogFixture(source) {
  const marker = "enabled: false, allowedUrls:";
  if (source.split(marker).length !== 2) throw new Error("property_facts_catalog_fixture_changed");
  return ts.transpileModule(source.replace(marker, 'enabled: id === "fema.nri", allowedUrls:'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
};
