import { createSmokeCspRecorder } from '../shell/smoke-csp-native';

function config(extra: Record<string, unknown>) {
  let result: { server: string; serverOrigin: string; smokeCsp: boolean; smokeCspOrigin?: string };
  jest.isolateModules(() => {
    jest.doMock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra } } }));
    result = jest.requireActual('./build').buildConfig;
  });
  return result!;
}

describe('docs/specs/native-apps.md — local HTTPS runtime origin', () => {
  afterEach(() => { jest.dontMock('expo-constants'); });
  it.each(['http', 'https'])('preserves the configured %s local origin at runtime', scheme => {
    const serverOrigin = `${scheme}://localhost:3340`;
    expect(config({ server: 'local', serverOrigin }).serverOrigin).toBe(serverOrigin);
  });
  it.each(['https://evil.test:3340', 'ftp://localhost:3340', 'https://localhost:3340/path', 'https://user@localhost:3340'])('rejects a mismatched local origin %p', serverOrigin => {
    expect(() => config({ server: 'local', serverOrigin })).toThrow();
  });
  it.each(['beta', 'production'])('cannot enable CSP recording in a %s build', server => {
    const build = config({server, smokeCsp: true, smokeCspOrigin:'http://localhost:55000'});
    expect(build.smokeCsp).toBe(false);
    const recorder = createSmokeCspRecorder(build);
    const payload = 'malformed payload with PRIVATE_REFERRER?token=private';
    const data = JSON.stringify({version:1,type:'smoke-csp',payload});
    const parse = jest.spyOn(JSON,'parse');
    try {
      expect(recorder.capture({url:build.serverOrigin,data})).toBe(false);
      expect(parse).not.toHaveBeenCalled();
    } finally { parse.mockRestore(); }
  });
  it('requires local and an explicit smoke-only flag to record CSP', () => {
    expect(config({server:'local',serverOrigin:'https://localhost:3340',smokeCsp:true,smokeCspOrigin:'http://localhost:55000'}).smokeCsp).toBe(true);
    expect(config({server:'local',serverOrigin:'https://localhost:3340'}).smokeCsp).toBe(false);
  });
  it.each(['beta', 'production'])('ignores the private control before URL parsing in a %s build', server => {
    jest.isolateModules(() => {
      jest.doMock('expo-constants', () => ({__esModule:true, default:{expoConfig:{extra:{
        server, smokeCsp:true, smokeCspOrigin:'http://localhost:55000',
      }}}}));
      const build = jest.requireActual('./build').buildConfig;
      const {handleSmokeCspFlushLink, smokeCspRecorder} = jest.requireActual('../shell/smoke-csp-native');
      const {redirectSystemPath} = jest.requireActual('../app/+native-intent');
      const path = 'realti://smoke-csp/flush?checkpoint=11111111-2222-4333-8444-555555555555';
      const flush = jest.spyOn(smokeCspRecorder, 'flush');
      const parse = jest.spyOn(global, 'URL');
      try {
        expect(build.smokeCsp).toBe(false);
        expect(handleSmokeCspFlushLink(path, false)).toBe(false);
        expect(parse).not.toHaveBeenCalled();
      } finally { parse.mockRestore(); }
      try {
        expect(redirectSystemPath({path, initial:false})).toBe('/');
        expect(flush).not.toHaveBeenCalled();
      } finally { flush.mockRestore(); }
    });
  });
  it('keeps deployed origins pinned', () => {
    expect(() => config({ server: 'production', serverOrigin: 'https://localhost:3340' })).toThrow();
    expect(config({ server: 'production', serverOrigin: 'https://realti.jondevs.com' }).serverOrigin).toBe('https://realti.jondevs.com');
  });
});
