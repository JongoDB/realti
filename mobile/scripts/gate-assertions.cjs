const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

function assertConfig(config, server, version) {
  assert.equal(config.extra.server, server.server);
  assert.equal(config.extra.serverOrigin, server.serverOrigin);
  assert.equal(config.extra.minNativeApi, server.minNativeApi);
  assert.equal(config.version, version);
  assert.equal(config.ios.bundleIdentifier, 'com.jongodb.realti');
  const host = new URL(server.serverOrigin).host;
  assert.deepEqual([...config.ios.associatedDomains].sort(), [`applinks:${host}`, `webcredentials:${host}`].sort());
}
function assertBundle(directory) {
  const bundles = [];
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (/\.(?:js|hbc|bundle)$/.test(entry.name)) bundles.push(file);
    }
  }
  visit(directory);
  assert.ok(bundles.length, 'Expo export produced no iOS JavaScript or Hermes bundle');
  for (const file of bundles) {
    assert.doesNotMatch(readFileSync(file).toString('utf8'), /drizzle|server-only|lib[\\/]db|next[\\/]headers/i, `Server module in native bundle: ${file}`);
  }
  return bundles.length;
}
module.exports = { assertConfig, assertBundle };
