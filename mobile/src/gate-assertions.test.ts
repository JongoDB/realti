import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { assertBundle, assertConfig } = jest.requireActual('../scripts/gate-assertions.cjs');
describe('docs/specs/native-apps.md', () => {
  it.each(['drizzle', 'server-only', 'lib/db', 'next/headers'])('rejects exported native code containing %s', marker => {
    const dir = mkdtempSync(join(tmpdir(), 'realti-bundle-test-'));
    try {
      writeFileSync(join(dir, 'entry.js'), `const moduleName = ${JSON.stringify(marker)};`);
      expect(() => assertBundle(dir)).toThrow('Server module');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('rejects incorrect config origins, entitlements and bundle IDs', () => {
    const server = { server: 'beta', serverOrigin: 'https://realti-beta.jondevs.com', minNativeApi: 1 };
    const config = { extra: server, version: '0.2.0', ios: {
      bundleIdentifier: 'com.jongodb.realti', associatedDomains: ['applinks:realti-beta.jondevs.com', 'webcredentials:realti-beta.jondevs.com'],
    } };
    expect(() => assertConfig(config, server, '0.2.0')).not.toThrow();
    expect(() => assertConfig({ ...config, extra: { ...server, serverOrigin: 'https://evil.test' } }, server, '0.2.0')).toThrow();
    expect(() => assertConfig({ ...config, ios: { ...config.ios, bundleIdentifier: 'wrong' } }, server, '0.2.0')).toThrow();
    expect(() => assertConfig({ ...config, ios: { ...config.ios, associatedDomains: ['applinks:evil.test'] } }, server, '0.2.0')).toThrow();
  });
});
