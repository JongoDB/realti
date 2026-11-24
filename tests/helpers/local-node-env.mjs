/**
 * Environment for child Node processes that use only local services/fixtures.
 * macOS system CA loading can exceed their deadlines; these children do not
 * need that trust store. The undefined value also clears Playwright's inherited
 * environment merge; Node omits it from the actual child environment.
 * @param {Record<string, string | undefined>} [source]
 * @returns {Record<string, string | undefined>}
 */
export function localNodeEnv(source = process.env) {
  return { ...source, NODE_USE_SYSTEM_CA: undefined };
}
