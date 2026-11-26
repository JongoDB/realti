import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ExpoConfig } from 'expo/config';

const helper = pathToFileURL(resolve(__dirname, 'smoke-signing.mjs')).href;
const appID = 'TEAM123456.com.jongodb.realti';
const settings = {
  PLATFORM_NAME: 'iphonesimulator', SDKROOT: '/SDKs/iPhoneSimulator27.0.sdk', CODE_SIGN_IDENTITY: '-',
  CODE_SIGNING_ALLOWED: 'YES', CODE_SIGN_STYLE: 'Manual',
};

// Run the real ESM helper in Node; inputs are fake JSON/XML, with no native commands.
function verify(method: string, ...args: unknown[]) {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: 'test' };
  Reflect.deleteProperty(env, 'NODE_ENV');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    try {
      const signing = await import(${JSON.stringify(helper)});
      const value = signing[${JSON.stringify(method)}](...${JSON.stringify(args)});
      console.log(JSON.stringify({ value }));
    } catch (error) { console.log(JSON.stringify({ error: error.message })); }
  `], { encoding: 'utf8', env });
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

function plist(body: string) {
  return `<?xml version="1.0"?><plist version="1.0"><dict>${body}</dict></plist>`;
}
const identifiers = `<key>application-identifier</key><string>${appID}</string>`;
const groups = `<key>keychain-access-groups</key><array><string>${appID}</string></array>`;

describe('docs/specs/native-apps.md — row 100b3 bounded simulator signing', () => {
  describe('app config', () => {
    const keys = ['REALTI_SMOKE', 'REALTI_SERVER', 'REALTI_LOCAL_PORT', 'REALTI_SMOKE_CSP_PORT', 'APPLE_TEAM_ID'] as const;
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
    function config(env: Record<string, string | undefined> = {}) {
      Object.assign(process.env, env);
      let result: ExpoConfig;
      jest.isolateModules(() => { result = jest.requireActual('../app.config').default; });
      return result!;
    }

    it('derives local smoke Keychain entitlements and appleTeamId from the same runtime prefix', () => {
      const result = config({ REALTI_SMOKE: '1', REALTI_SERVER: 'local', REALTI_SMOKE_CSP_PORT: '55000', APPLE_TEAM_ID: 'TEAM123456' });
      expect(result.ios?.appleTeamId).toBe('TEAM123456');
      expect(result.ios?.entitlements).toEqual({
        'application-identifier': appID, 'keychain-access-groups': [appID],
      });
      expect(result.ios?.associatedDomains).toEqual(['applinks:localhost:3340', 'webcredentials:localhost:3340']);
      expect(result.ios?.infoPlist).not.toHaveProperty('ITSAppUsesNonExemptEncryption');
    });

    it.each([undefined, '', 'team123456', 'TEAM12345', 'TEAM1234567', 'TEAM-23456', ' TEAM123456', 'TEAM123456\n'])('rejects invalid smoke APPLE_TEAM_ID %p', prefix => {
      process.env.REALTI_SMOKE = '1';
      process.env.REALTI_SERVER = 'local';
      if (prefix !== undefined) process.env.APPLE_TEAM_ID = prefix;
      expect(() => config()).toThrow(/APPLE_TEAM_ID/);
    });

    it.each([
      { REALTI_SERVER: 'local' }, { REALTI_SERVER: 'beta' }, { REALTI_SERVER: 'production' },
      { REALTI_SERVER: 'beta', REALTI_SMOKE: '1' }, { REALTI_SERVER: 'production', REALTI_SMOKE: '1' },
      { REALTI_SERVER: 'local', REALTI_SMOKE: '0' },
    ])('keeps normal config free of smoke entitlements: %j', env => {
      const result = config({ ...env, APPLE_TEAM_ID: 'TEAM123456' });
      expect(result.ios).not.toHaveProperty('entitlements');
      expect(result.ios?.appleTeamId).toBe('TEAM123456');
      expect(result.ios?.infoPlist).not.toHaveProperty('ITSAppUsesNonExemptEncryption');
    });

    it('does not require a prefix for normal release config', () => {
      expect(config({ REALTI_SERVER: 'production' }).ios?.appleTeamId).toBeUndefined();
    });
  });

  describe('effective build settings', () => {
    it('returns every parsed Xcode record for the receipt, accepting absent or empty team/profile settings', () => {
      const records = [
        { target: 'Realti', action: 'build', buildSettings: { ...settings, DEVELOPMENT_TEAM: '', PROVISIONING_PROFILE_SPECIFIER: '', PRODUCT_BUNDLE_IDENTIFIER: 'com.jongodb.realti' } },
        { target: 'RealtiTests', buildSettings: { ...settings, PROVISIONING_PROFILE: '', PROVISIONING_PROFILE_REQUIRED: 'NO', PROVISIONING_PROFILE_SUPPORTED: 'YES', PROVISIONING_PROFILE_REQUIRED_YES_YES: 'YES' } },
      ];
      expect(verify('verifySimulatorBuildSettings', JSON.stringify(records))).toEqual({ value: records });
    });

    it.each(['invalid', 'null', '{}', '[]', '[null]', '[{}]', '[{"buildSettings":null}]', '[{"buildSettings":[]}]'])('rejects malformed or empty Xcode settings: %s', raw => {
      expect(verify('verifySimulatorBuildSettings', raw).error).toMatch(/Simulator build settings/);
    });

    it.each([
      ['SDKROOT', '/SDKs/iPhoneOS27.0.sdk'], ['SDKROOT', undefined], ['SDKROOT', 'iphoneos'],
      ['PLATFORM_NAME', 'iphoneos'], ['PLATFORM_NAME', undefined],
      ['CODE_SIGN_IDENTITY', 'Apple Development'], ['CODE_SIGN_IDENTITY', undefined],
      ['CODE_SIGNING_ALLOWED', 'NO'], ['CODE_SIGNING_ALLOWED', true],
      ['CODE_SIGN_STYLE', 'Automatic'], ['CODE_SIGN_STYLE', undefined],
      ['DEVELOPMENT_TEAM', 'TEAM123456'], ['DEVELOPMENT_TEAM', null],
      ['PROVISIONING_PROFILE', 'profile-fixture'], ['PROVISIONING_PROFILE_SPECIFIER', 'profile-fixture'],
      ['PROVISIONING_PROFILE_REQUIRED', 'YES'], ['EXPANDED_PROVISIONING_PROFILE', 'profile-fixture'],
      ['PROVISIONING_PROFILE_SPECIFIER', null],
    ])('rejects unsafe effective %s=%p in any record', (key, value) => {
      const records = [{ buildSettings: settings }, { buildSettings: { ...settings, [key as string]: value } }];
      expect(verify('verifySimulatorBuildSettings', JSON.stringify(records)).error).toMatch(/Simulator build settings/);
    });
  });

  describe('Mach-O entitlement section', () => {
    const xml = plist(identifiers + groups);
    function dump(arch: string) {
      const bytes = Buffer.from(xml);
      const rows = [];
      for (let i = 0; i < bytes.length; i += 16) {
        const words = [];
        for (let j = i; j < Math.min(i + 16, bytes.length);) {
          const width = arch === 'arm64' && j + 4 <= bytes.length ? 4 : 1;
          const word = Buffer.from(bytes.subarray(j, j + width));
          words.push((width === 4 ? word.reverse() : word).toString('hex'));
          j += width;
        }
        rows.push((0x1000 + i).toString(16) + '\t' + words.join(' '));
      }
      return rows.join('\n');
    }
    it.each(['arm64', 'x86_64'])('decodes the actual otool %s section format into a plist', arch => {
      expect(verify('decodeSimulatorEntitlements', dump(arch), arch)).toEqual({ value: xml });
    });
    it.each(['', 'header only', '00001000 zzzzzzzz', '00001000 123456', '00001000 00'])('rejects a missing, malformed or non-plist section: %p', raw => {
      expect(verify('decodeSimulatorEntitlements', raw, 'arm64').error).toMatch(/Simulator entitlements/);
    });
  });

  describe('signed entitlements', () => {
    it('returns parsed entitlements with the exact application ID and a matching Keychain group', () => {
      const xml = plist(identifiers + groups + '<key>com.apple.developer.associated-domains</key><array><string>applinks:localhost:3340</string></array><key>get-task-allow</key><false/>');
      expect(verify('verifySimulatorEntitlements', xml, appID)).toEqual({ value: {
        'application-identifier': appID, 'keychain-access-groups': [appID],
        'com.apple.developer.associated-domains': ['applinks:localhost:3340'],
        'get-task-allow': false,
      } });
    });

    it('allows other Keychain groups when the expected app ID is present', () => {
      const xml = plist(identifiers + `<key>keychain-access-groups</key><array><string>shared-fixture</string><string>${appID}</string></array>`);
      expect(verify('verifySimulatorEntitlements', xml, appID)).toEqual({ value: {
        'application-identifier': appID, 'keychain-access-groups': ['shared-fixture', appID],
      } });
    });

    it.each([
      '', 'invalid', '<plist version="1.0"><array/></plist>', plist(''), plist(identifiers), plist(groups),
      plist(identifiers + '<key>keychain-access-groups</key><string>TEAM123456.com.jongodb.realti</string>'),
      plist(identifiers + '<key>keychain-access-groups</key><array/>'),
      plist(identifiers + '<key>keychain-access-groups</key><array><string>shared-fixture</string></array>'),
      plist('<key>application-identifier</key><string>TEAM123456.com.jongodb.other</string>' + groups),
    ])('rejects missing or mismatched app ID/Keychain metadata: %#', xml => {
      expect(verify('verifySimulatorEntitlements', xml, appID).error).toMatch(/Simulator entitlements/);
    });
  });
});
