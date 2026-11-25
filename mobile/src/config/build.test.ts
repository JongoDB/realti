function config(extra: Record<string, unknown>) {
  let result: { serverOrigin: string };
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
  it('keeps deployed origins pinned', () => {
    expect(() => config({ server: 'production', serverOrigin: 'https://localhost:3340' })).toThrow();
    expect(config({ server: 'production', serverOrigin: 'https://realti.jondevs.com' }).serverOrigin).toBe('https://realti.jondevs.com');
  });
});
