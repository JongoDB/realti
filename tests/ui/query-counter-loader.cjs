// Injected only by the guarded local E2E build, never by ordinary builds.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ts = require("typescript");
module.exports = function queryCounter(source) {
  let instrumented;
  if (this.resourcePath.endsWith("/lib/db/client.ts")) {
    const replaced = source.replace('drizzlePg(pool, { schema })', 'drizzlePg(pool, { schema, logger: queryLogger })');
    if (replaced === source) throw new Error("query_counter_injection_failed");
    instrumented = 'import { queryLogger } from "../../tests/ui/query-counter.mjs";\n' + replaced;
  } else {
    const replaced = source.replace("export async function ensureHomeFacts(", "async function ensureHomeFactsImpl(");
    if (replaced === source) throw new Error("query_counter_injection_failed");
    instrumented = 'import { backgroundQueries } from "../../tests/ui/query-counter.mjs";\n' + replaced +
      '\nexport const ensureHomeFacts: typeof ensureHomeFactsImpl = (...args) => backgroundQueries(() => ensureHomeFactsImpl(...args));\n';
  }
  return ts.transpileModule(instrumented, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
};
