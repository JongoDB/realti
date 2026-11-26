import type { ExpoConfig } from 'expo/config';
import { serverConfig } from './servers';

describe('docs/specs/native-apps.md — local HTTPS smoke configuration', () => {
  it('uses HTTPS only when the local scheme requests it', () => {
    expect(serverConfig('local', '3340', 'https')).toEqual({
      server: 'local', serverOrigin: 'https://localhost:3340', minNativeApi: 2,
    });
    expect(serverConfig('local', '3340').serverOrigin).toBe('http://localhost:3340');
    expect(serverConfig('local', '3341', 'http').serverOrigin).toBe('http://localhost:3341');
  });

  it.each(['', 'ftp', 'HTTPS', 'https://', 'https://other.test'])('refuses an invalid local scheme %p', scheme => {
    expect(() => serverConfig('local', '3340', scheme)).toThrow(/local.*scheme/i);
  });

  it.each(['0', '65536', '3340/path', 'nope'])('still refuses an invalid local port %p', port => {
    expect(() => serverConfig('local', port, 'https')).toThrow(/local.*port/i);
  });

  it.each([
    ['beta', 'https://realti-beta.jondevs.com'],
    ['production', 'https://realti.jondevs.com'],
  ])('keeps %s pinned regardless of local-only arguments', (name, origin) => {
    expect(serverConfig(name, 'invalid', 'invalid').serverOrigin).toBe(origin);
  });

  describe('app config', () => {
    const keys = ['REALTI_SERVER', 'REALTI_LOCAL_PORT', 'REALTI_LOCAL_SCHEME', 'REALTI_SMOKE', 'REALTI_SMOKE_CSP_PORT', 'APPLE_TEAM_ID'] as const;
    let previous: (string | undefined)[];
    beforeEach(() => {
      previous = keys.map(key => process.env[key]);
      keys.forEach(key => { delete process.env[key]; });
    });
    afterEach(() => {
      keys.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
    });
    function config(env: Record<string, string>) {
      Object.assign(process.env, env);
      let result: ExpoConfig;
      jest.isolateModules(() => { result = jest.requireActual('../../app.config').default; });
      return result!;
    }

    it('passes the HTTPS public origin into the local smoke config', () => {
      const result = config({ REALTI_SERVER: 'local', REALTI_LOCAL_PORT: '3340', REALTI_LOCAL_SCHEME: 'https',
        REALTI_SMOKE: '1', REALTI_SMOKE_CSP_PORT:'55000', APPLE_TEAM_ID: 'TEAM123456' });
      expect(result.extra).toEqual({ server: 'local', serverOrigin: 'https://localhost:3340', minNativeApi: 2, smokeCsp: true, smokeCspOrigin: 'http://localhost:55000' });
      expect(result.ios?.associatedDomains).toEqual(['applinks:localhost:3340', 'webcredentials:localhost:3340']);
      expect(result.ios?.entitlements).toEqual({
        'application-identifier': 'TEAM123456.com.jongodb.realti',
        'keychain-access-groups': ['TEAM123456.com.jongodb.realti'],
      });
      expect(result.ios?.infoPlist).not.toHaveProperty('ITSAppUsesNonExemptEncryption');
    });

    it('preserves HTTP local development when the scheme is unset', () => {
      const result = config({ REALTI_SERVER: 'local' });
      expect(result.extra?.serverOrigin).toBe('http://localhost:3340');
      expect(result.ios?.infoPlist?.NSAppTransportSecurity).toEqual({ NSAllowsLocalNetworking: true });
      expect(result.ios).not.toHaveProperty('entitlements');
    });

    it.each(['beta', 'production'])('preserves %s config with the local HTTPS variable set', name => {
      const result = config({ REALTI_SERVER: name, REALTI_LOCAL_SCHEME: 'https', REALTI_SMOKE: '1' });
      expect(result.extra).not.toHaveProperty('smokeCsp');
      expect(result.extra?.serverOrigin).toBe(name === 'beta' ? 'https://realti-beta.jondevs.com' : 'https://realti.jondevs.com');
      expect(result.ios).not.toHaveProperty('entitlements');
      expect(result.ios?.infoPlist).not.toHaveProperty('ITSAppUsesNonExemptEncryption');
    });
  });
});
