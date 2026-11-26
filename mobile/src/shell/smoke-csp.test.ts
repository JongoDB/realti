import { smokeCspFlushScript, smokeCspScript } from './smoke-csp';

const origin = 'https://localhost:3340';
function execute(script: string, pageOrigin = origin) {
  const listeners = new Map<string, (event: unknown) => void>();
  const fetch = jest.fn().mockResolvedValue({ ok: true });
  const postMessage = jest.fn();
  const window = { top: undefined as unknown, ReactNativeWebView: { postMessage } };
  window.top = window;
  const document = { addEventListener: jest.fn((name, listener) => listeners.set(name, listener)) };
  new Function('window', 'document', 'location', 'fetch', script)(window, document, { origin: pageOrigin }, fetch);
  return { listeners, fetch, document, messages: postMessage };
}

describe('docs/specs/native-apps.md — local smoke CSP evidence', () => {
  it.each(["quote'\"",'</script>', '\u2028'])('serializes the flush argument %p without executing it', checkpoint => {
    const receive = jest.fn();
    new Function('window',smokeCspFlushScript(checkpoint))({__realtiSmokeCspFlush:receive});
    expect(receive).toHaveBeenCalledWith(checkpoint);
  });
  it.each(['beta', 'production'] as const)('%s never installs a listener or sends reports, even with the smoke flag', server => {
    expect(smokeCspScript({ server, serverOrigin: origin, smokeCsp: true })).toBeUndefined();
  });
  it('requires an explicit local smoke flag and a literal localhost origin', () => {
    expect(smokeCspScript({ server: 'local', serverOrigin: origin, smokeCsp: false })).toBeUndefined();
    for (const serverOrigin of ['https://localhost.evil.test:3340', 'https://elsewhere.test', `${origin}/path`, `https://user@localhost:3340`, 'data:text/plain,private']) {
      expect(smokeCspScript({ server: 'local', serverOrigin, smokeCsp: true })).toBeUndefined();
    }
  });
  it('installs before page content and acknowledges readiness without page details', () => {
    const script = smokeCspScript({ server: 'local', serverOrigin: origin, smokeCsp: true })!;
    const { document, fetch, messages } = execute(script);
    expect(document.addEventListener).toHaveBeenCalledWith('securitypolicyviolation', expect.any(Function), true);
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.parse(messages.mock.calls[0][0])).toEqual({version:1,type:'smoke-csp',payload:'{"type":"ready"}'});
    expect(execute(script, 'https://elsewhere.test').fetch).not.toHaveBeenCalled();
  });
  it.each([
    ['https://user:password@blocked.example:8443/private?token=PRIVATE_CANARY#secret', 'https://blocked.example:8443'],
    [`${origin}/secret?email=PRIVATE_CANARY`, origin],
    ['blob:https://blocked.example/PRIVATE_CANARY', 'https://blocked.example'],
    ['data:text/plain,PRIVATE_CANARY', null], ['inline', null], ['eval', null], ['invalid PRIVATE_CANARY', null],
  ])('sends only the directive and origin for %p', (blockedURI, blockedOrigin) => {
    const { listeners, fetch, messages } = execute(smokeCspScript({ server: 'local', serverOrigin: origin, smokeCsp: true })!);
    const event = { effectiveDirective: 'script-src-elem', blockedURI, documentURI: `${origin}/PRIVATE_CANARY`, sample: 'PRIVATE_CANARY', referrer: `${origin}/PRIVATE_CANARY?token=secret` };
    listeners.get('securitypolicyviolation')!(event);
    const envelope = JSON.parse(messages.mock.calls[1][0]);
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.parse(envelope.payload)).toEqual({ type: 'violation', directive: 'script-src-elem', blockedOrigin });
    expect(envelope.payload).not.toMatch(/PRIVATE_CANARY|password|token|documentURI|sample/);
  });
});
