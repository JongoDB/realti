import { redirectSystemPath } from '../app/+native-intent';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: {
  version: '0.2.0', ios: { buildNumber: '4' },
  extra: { server: 'beta', serverOrigin: 'https://realti-beta.jondevs.com', minNativeApi: 1 },
} } }));

describe('docs/specs/native-apps.md', () => {
  it('routes claimed server URLs to the shell and strips custom-scheme parameters', () => {
    for (const initial of [true, false]) {
      expect(redirectSystemPath({ path: 'realti://s/a?token=secret&cookie=secret', initial })).toBe('/');
      expect(redirectSystemPath({ path: 'https://evil.test/s/a', initial })).toBe('/');
      expect(redirectSystemPath({ path: 'https://realti-beta.jondevs.com/account', initial })).toBe('/');
      expect(redirectSystemPath({ path: 'https://realti-beta.jondevs.com/invite/a', initial })).toBe('/?incoming=%2Finvite%2Fa');
    }
  });
});
