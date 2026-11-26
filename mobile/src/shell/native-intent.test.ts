import { redirectSystemPath } from '../app/+native-intent';
import { buildConfig } from '../config/build';
import { smokeCspRecorder } from './smoke-csp-native';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: {
  version: '0.2.0', ios: { buildNumber: '4' },
  extra: { server: 'beta', serverOrigin: 'https://realti-beta.jondevs.com', minNativeApi: 1 },
} } }));

describe('docs/specs/native-apps.md', () => {
  const original = {...buildConfig};
  afterEach(()=>{Object.assign(buildConfig,original);jest.restoreAllMocks();});
  it('flushes only a warm local-smoke control link without routing or accepting arbitrary parameters', () => {
    const flush = jest.spyOn(smokeCspRecorder,'flush').mockResolvedValue();
    Object.assign(buildConfig,{server:'local',serverOrigin:'https://localhost:3340',smokeCsp:true,smokeCspOrigin:'http://localhost:55000'});
    const path = 'realti://smoke-csp/flush?checkpoint=11111111-2222-4333-8444-555555555555';
    expect(redirectSystemPath({path,initial:false})).toBe('');
    expect(flush).toHaveBeenCalledTimes(1);
    for(const invalid of [path+'&cookie=private',path+'#private',path.replace('/flush','/other'),
      path+'\n', path+'&checkpoint=11111111-2222-4333-8444-555555555555',
      path.replace('smoke-csp/', 'smoke-csp.evil/'), path.replace('11111111', '%311111111')]) {
      expect(redirectSystemPath({path:invalid,initial:false})).toBe('/');
    }
    expect(redirectSystemPath({path,initial:true})).toBe('/');
    Object.assign(buildConfig,original);
    expect(redirectSystemPath({path,initial:false})).toBe('/');
    expect(flush).toHaveBeenCalledTimes(1);
  });
  it('pins Expo Router ignoring an empty warm-link result', () => {
    const linking = readFileSync(resolve(__dirname,'../../node_modules/expo-router/build/link/linking.js'),'utf8');
    expect(linking).toMatch(/if \(href\)\s*\{\s*listener\(href\)/);
  });
  it('accepts the private warm control with the actual React Native URL implementation', () => {
    const NativeURL = jest.requireActual('react-native/Libraries/Blob/URL').URL;
    const previous = global.URL;
    const flush = jest.spyOn(smokeCspRecorder, 'flush').mockResolvedValue();
    Object.assign(buildConfig, {server:'local', serverOrigin:'https://localhost:3340', smokeCsp:true, smokeCspOrigin:'http://localhost:55000'});
    try {
      global.URL = NativeURL;
      expect(redirectSystemPath({path:'realti://smoke-csp/flush?checkpoint=11111111-2222-4333-8444-555555555555', initial:false})).toBe('');
      expect(flush).toHaveBeenCalledWith('11111111-2222-4333-8444-555555555555');
    } finally { global.URL = previous; }
  });
  it('routes claimed server URLs to the shell and strips custom-scheme parameters', () => {
    for (const initial of [true, false]) {
      expect(redirectSystemPath({ path: 'realti://s/a?token=secret&cookie=secret', initial })).toBe('/');
      expect(redirectSystemPath({ path: 'https://evil.test/s/a', initial })).toBe('/');
      expect(redirectSystemPath({ path: 'https://realti-beta.jondevs.com/account', initial })).toBe('/');
      expect(redirectSystemPath({ path: 'https://realti-beta.jondevs.com/invite/a', initial })).toBe('/?incoming=%2Finvite%2Fa');
    }
  });
});
