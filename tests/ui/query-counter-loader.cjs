// Injected only by the guarded local E2E build, never by ordinary builds.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");
module.exports = function queryCounter(source) {
  const instrumented = 'import { queryLogger } from "../../tests/ui/query-counter.mjs";\n' +
    source.replace('drizzlePg(pool, { schema })', 'drizzlePg(pool, { schema, logger: queryLogger })');
  if (instrumented === source) throw new Error("query_counter_injection_failed");
  return ts.transpileModule(instrumented, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
};
