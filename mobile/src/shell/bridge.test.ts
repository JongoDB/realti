import { assignScript, navigateScript, pageScript, readPageMessage } from './bridge';

const origin = 'https://realti-beta.jondevs.com';
const data = JSON.stringify({ version: 1, type: 'chrome', nav: null });

describe('docs/specs/native-apps.md', () => {
  it("drops messages that don't parse or come from another frame or origin", () => {
    expect(readPageMessage({ data, url: `${origin}/account` }, origin)).toEqual({ version: 1, type: 'chrome', nav: null });
    for (const event of [
      { data: '{', url: origin },
      { data: JSON.stringify({ version: 2, type: 'chrome', nav: null }), url: origin },
      ...['https://other.test/', `${origin}.evil.test/`, `${origin}:8443/`, origin.replace('https:', 'http:'), 'about:blank', 'about:srcdoc', 'data:text/html,x', `blob:${origin}/id`, 'not a URL'].map(url => ({ data, url })),
    ]) expect(readPageMessage(event, origin)).toBeNull();
  });

  it('accepts the five household tabs and three family tabs, but refuses six', () => {
    const root = '/s/12345678-1234-1234-1234-123456789abc';
    const nav = ['homes', 'offers', 'add', 'plan', 'brief'].map(key => ({ key, label: key, href: `${root}/${key}`, current: false }));
    const read = (items: unknown[]) => readPageMessage({ data: JSON.stringify({ version: 1, type: 'chrome', nav: items }), url: origin }, origin);
    expect(read(nav)).toEqual({ version: 1, type: 'chrome', nav });
    const family = nav.filter(item => !['offers', 'plan'].includes(item.key));
    expect(read(family)).toEqual({ version: 1, type: 'chrome', nav: family });
    expect(read([...nav, { key: 'people', label: 'People', href: `${root}/members`, current: false }])).toBeNull();
  });

  it('drops additive unknown nav keys while retaining fully validated known tabs', () => {
    const root = '/s/12345678-1234-1234-1234-123456789abc';
    const homes = { key: 'homes', label: 'Homes', href: root, current: true };
    const future = { key: 'timeline', label: 'Timeline', href: `${root}/timeline`, current: false, futureMetadata: { enabled: true } };
    const brief = { key: 'brief', label: 'Brief', href: `${root}/criteria`, current: false };
    const read = (nav: unknown[], sender = origin) => readPageMessage({ data: JSON.stringify({ version: 1, type: 'chrome', nav }), url: sender }, origin);
    expect(read([homes, future, brief])).toEqual({ version: 1, type: 'chrome', nav: [homes, brief] });
    expect(read([future])).toEqual({ version: 1, type: 'chrome', nav: [] });
    // Count received items, including unsupported ones, before filtering.
    expect(read([homes, ...Array.from({ length: 5 }, (_, i) => ({ ...future, key: `future${i}` }))])).toBeNull();
    for (const broken of [{ ...homes, href: '/api/private' }, { ...homes, label: 'x'.repeat(41) }, { ...homes, extra: true }]) {
      expect(read([broken, future])).toBeNull();
    }
    expect(read([homes, future, homes])).toBeNull();
    expect(read([homes, null])).toBeNull();
    expect(read([homes, { label: 'Missing key' }])).toBeNull();
    expect(read([homes, future], 'https://other.test/')).toBeNull();
  });

  it('accepts http only for the configured local server and shares only same-origin https URLs', () => {
    expect(readPageMessage({ data, url: 'http://localhost:3340/' }, 'http://localhost:3340')).not.toBeNull();
    expect(readPageMessage({ data, url: 'http://realti.test/' }, 'http://realti.test')).toBeNull();
    const share = (url: string, sender = origin, server = origin) => readPageMessage({ data: JSON.stringify({ version: 1, type: 'share', url, title: 'Home' }), url: sender }, server);
    expect(share(`${origin}/account`)?.type).toBe('share');
    for (const url of ['https://other.test/', 'http://realti-beta.jondevs.com/', `${origin}/` + 'x'.repeat(2048)]) expect(share(url)).toBeNull();
    expect(share('http://localhost:3340/', 'http://localhost:3340/', 'http://localhost:3340')).toBeNull();
  });

  it('uses every shared schema including strict keys and payload limits', () => {
    const history = { version: 1, type: 'history', action: 'replace', href: '/account?tab=profile', documentId: '11111111-1111-4111-8111-111111111111', position: 0 };
    expect(readPageMessage({ data: JSON.stringify(history), url: `${origin}/account?tab=profile` }, origin)).toEqual(history);
    expect(readPageMessage({ data: JSON.stringify(history), url: 'https://foreign.test/account' }, origin)).toBeNull();
    expect(readPageMessage({ data: JSON.stringify({ ...history, position: -1 }), url: origin }, origin)).toBeNull();
    for (const message of [
      { version: 1, type: 'haptic', kind: 'heavy' },
      { version: 1, type: 'add-passkey', extra: true },
      { version: 1, type: 'chrome', nav: [{ key: 'homes', label: 'Homes', href: '/s/not-a-uuid', current: true }] },
      { version: 1, type: 'share', url: `${origin}/`, title: 'x'.repeat(201) },
    ]) expect(readPageMessage({ data: JSON.stringify(message), url: origin }, origin)).toBeNull();
    for (const type of ['add-passkey', 'haptic']) {
      const message = { version: 1, type, ...(type === 'haptic' ? { kind: 'medium' } : {}) };
      expect(readPageMessage({ data: JSON.stringify(message), url: origin }, origin)).toEqual(message);
    }
  });

  it.each(['replace', 'push'] as const)('serializes hostile navigation arguments for %s without executing them', mode => {
    const href = '/s/";globalThis.pwned=true;//</script>\u2028\'quoted';
    const navigate = jest.fn();
    const scope = { __realti: { navigate } };
    Function('window', navigateScript(href, mode))(scope);
    expect(navigate).toHaveBeenCalledWith(href, mode);
    expect(navigateScript(href, mode)).toContain(JSON.stringify(href));
    expect(navigateScript(href, mode)).toContain(JSON.stringify(mode));
    expect((globalThis as { pwned?: boolean }).pwned).toBeUndefined();
  });

  it.each(['refresh', 'scrollTop'] as const)('injects %s with serialized property access', method => {
    const call = jest.fn();
    Function('window', pageScript(method))({ __realti: { [method]: call } });
    expect(call).toHaveBeenCalledWith();
    expect(pageScript(method)).toContain(JSON.stringify(method));
  });
  it('serializes hostile full-navigation URLs without executing their contents', () => {
    const url = `${origin}/?q="';globalThis.pwned=true;</script>\u2028`;
    const assign = jest.fn();
    Function('location', assignScript(url))({ assign });
    expect(assign).toHaveBeenCalledWith(url);
    expect(assignScript(url)).toContain(JSON.stringify(url));
    expect((globalThis as { pwned?: boolean }).pwned).toBeUndefined();
  });
});
