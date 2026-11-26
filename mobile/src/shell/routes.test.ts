import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { HybridHistory, nativeNavigationScript, nativeRoute } from './routes';

const origin = 'https://realti-beta.jondevs.com';
const home = '/s/12345678-1234-1234-1234-123456789abc';
const yaml = createRequire(__filename)('js-yaml') as { loadAll(source: string): unknown[] };
describe('docs/specs/native-apps.md · hybrid homes routing', () => {
  it('proves native to web to edge-swipe return in Maestro before later vote and removal steps', () => {
    const [, commands] = yaml.loadAll(readFileSync(resolve(__dirname, '../../smoke/homes-list.yaml'), 'utf8'));
    const steps = commands as Record<string, unknown>[];
    const open = steps.findIndex(step => step.tapOn === 'Open home, Smoke fixture home');
    const swipe = steps.findIndex((step, index) => index > open && Boolean(step.swipe));
    const vote = steps.findIndex(step => step.tapOn === 'Yes, Smoke fixture home');
    expect(open).toBeGreaterThan(0);
    expect(swipe).toBeGreaterThan(open);
    expect(vote).toBeGreaterThan(swipe);
    expect(steps.slice(open, swipe)).toContainEqual({ extendedWaitUntil: { visible: 'Share', timeout: 15000 } });
    expect(steps.slice(open, swipe)).toContainEqual({ assertNotVisible: { id: 'native-homes-list' } });
    expect(steps.slice(open, swipe)).toContainEqual({ assertVisible: { id: 'native-hybrid-back' } });
    expect(steps[swipe]).toEqual({ swipe: { start: '1%, 45%', end: '90%, 45%', duration: 500 } });
    expect(steps.slice(swipe, vote)).toContainEqual({ extendedWaitUntil: { visible: { id: 'native-homes-list' }, timeout: 15000 } });
    expect(steps.slice(swipe, vote)).toContainEqual({ assertVisible: { id: 'native-tab-homes', selected: true } });
    expect(steps.slice(swipe, vote)).toContainEqual({ assertNotVisible: 'Share' });
  });
  it('routes only the exact homes list natively and preserves query state', () => {
    expect(nativeRoute(`${home}?q=Boston&view=turn&sort=new`, origin)).toEqual({
      kind: 'homes', path: `${home}?q=Boston&view=turn&sort=new`,
    });
    expect(nativeRoute(`${origin}${home}`, origin)).toEqual({ kind: 'homes', path: home });
    expect(nativeRoute(`${home}?q=Boston#anchor`, origin)).toEqual({ kind: 'homes', path: `${home}?q=Boston` });
    for (const path of ['/', '/account', '/invite/token', `${home}/homes/new`, `${home}/homes/home`, `${home}/homes/home/edit`, `${home}/criteria`, `${home}/offers`, `${home}/members`, `${home}/plan/intake`]) {
      expect(nativeRoute(path, origin)).toBeNull();
    }
  });
  it('refuses foreign origins, credentials, ambiguous paths and malformed search ids', () => {
    for (const path of [`https://foreign.example${home}`, `https://user@realti-beta.jondevs.com${home}`, `//foreign.example${home}`, '/s/not-a-search', '/s/%2e%2e', `${home}/../account`, `${home}\\homes`, '/api/v1/searches/example/homes']) {
      expect(nativeRoute(path, origin)).toBeNull();
    }
  });
  it('keeps native query replacements in native history and restores them after web detail', () => {
    const history = new HybridHistory();
    history.navigate({ kind: 'web', path: '/account' }, 'push');
    history.navigate({ kind: 'native', path: `${home}?view=turn` }, 'push');
    history.navigate({ kind: 'native', path: `${home}?q=Boston` }, 'replace');
    history.navigate({ kind: 'web', path: `${home}/homes/detail` }, 'push');
    expect(history.back()).toEqual({ kind: 'native', path: `${home}?q=Boston` });
    expect(history.back()).toEqual({ kind: 'web', path: '/account' });
    expect(history.back()).toBeNull();
  });
  it('bounds the hybrid back stack to the most recent fifty entries', () => {
    const history = new HybridHistory();
    for (let index = 0; index < 100; index++) history.navigate({ kind: 'web', path: `/page/${index}` }, 'push');
    const paths = [history.current()?.path];
    for (let entry = history.back(); entry; entry = history.back()) paths.push(entry.path);
    expect(paths).toHaveLength(50);
    expect(paths.at(-1)).toBe('/page/50');
  });
  it('restores a web back destination without keeping the page just left as a forward back target', () => {
    const history = new HybridHistory();
    history.navigate({ kind: 'web', path: '/account' }, 'push');
    history.navigate({ kind: 'web', path: '/offers' }, 'push');
    history.restore({ kind: 'web', path: '/account' });
    expect(history.current()).toEqual({ kind: 'web', path: '/account' });
    expect(history.previous()).toBeNull();
    history.navigate({ kind: 'web', path: '/brief' }, 'replace');
    expect(history.previous()).toBeNull();
  });
  it('captures native anchor clicks and blocks native-page prefetch without issuing navigation or network I/O', async () => {
    const fetcher = jest.fn(async (input: string, _init?: RequestInit) => new Response(input));
    const assign = jest.fn();
    const listeners = new Map<string, (event: unknown) => void>();
    const window = { fetch: fetcher, location: { href: `${origin}/account`, assign } };
    const document = { addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener) };
    runInNewContext(nativeNavigationScript(origin), { window, document, URL, Response, Promise, Headers, DOMException });
    const response = await window.fetch(`${origin}${home}?_rsc=fixture`, { headers: { RSC: '1', 'Next-Router-Prefetch': '1' } });
    expect(fetcher).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(response.url).toBe(`${origin}${home}?_rsc=fixture`);
    const event = { defaultPrevented: false, button: 0, target: { closest: () => ({ href: `${origin}${home}?q=Boston` }) }, preventDefault: jest.fn(), stopImmediatePropagation: jest.fn() };
    listeners.get('click')!(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith(`${origin}${home}?q=Boston`);
    await window.fetch(`${origin}/account`);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each<RequestInit>([
    { method: 'POST', headers: { RSC: '1', 'Next-Action': 'fixture' } },
    { method: 'POST', headers: { 'Next-Action': 'fixture' } },
    { method: 'HEAD', headers: { RSC: '1' } },
    { method: 'GET', headers: { RSC: '0' } },
    { method: 'GET', headers: {} },
  ])('passes through homes fetch $method / $headers without swallowing actions or ordinary fetches', async init => {
    const fetcher = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('ordinary'));
    const window = { fetch: fetcher, location: { href: `${origin}/account`, assign: jest.fn() } };
    runInNewContext(nativeNavigationScript(origin), { window, document: { addEventListener: jest.fn() }, URL, Response, Promise, Headers, DOMException });
    const url = `${origin}${home}`;
    expect(await (await window.fetch(url, init)).text()).toBe('ordinary');
    expect(fetcher).toHaveBeenCalledWith(url, init);
  });

  it.each(['request', 'init'] as const)('honors an aborted %s signal for a local RSC response', async source => {
    const fetcher = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('network'));
    const window = { fetch: fetcher, location: { href: `${origin}/account`, assign: jest.fn() } };
    runInNewContext(nativeNavigationScript(origin), { window, document: { addEventListener: jest.fn() }, URL, Response, Promise, Headers, DOMException });
    const controller = new AbortController();
    const reason = new DOMException('Fixture cancelled', 'AbortError'); controller.abort(reason);
    const request = new Request(`${origin}${home}`, { headers: { RSC: '1' }, ...(source === 'request' ? { signal: controller.signal } : {}) });
    await expect(window.fetch(request, source === 'init' ? { signal: controller.signal } : undefined)).rejects.toBe(reason);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses init method/header/signal overrides over Request fields without consuming the body', async () => {
    const fetcher = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('ordinary'));
    const window = { fetch: fetcher, location: { href: `${origin}/account`, assign: jest.fn() } };
    runInNewContext(nativeNavigationScript(origin), { window, document: { addEventListener: jest.fn() }, URL, Response, Promise, Headers, DOMException });
    const controller = new AbortController(); controller.abort();
    const request = new Request(`${origin}${home}`, { method: 'POST', headers: { 'Next-Action': 'fixture' }, signal: controller.signal });
    const response = await window.fetch(request, { method: 'GET', headers: { RSC: '1' }, signal: null });
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(fetcher).not.toHaveBeenCalled();
    const post = new Request(`${origin}${home}`, { method: 'POST', body: 'payload' });
    await window.fetch(post);
    expect(await post.text()).toBe('payload');
    await window.fetch(new Request(`${origin}${home}`, { headers: { RSC: '1' } }), { headers: {} });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
