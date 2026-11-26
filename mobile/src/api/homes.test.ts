import { createHomesClient, HomesFailure, type HomesClientOptions } from './homes';
import { homesFixture, homeId, root, searchId } from '../screens/homes-list.fixture';
import { fallbackErrorMessage } from '../../../lib/errors';

const origin = 'https://realti-beta.jondevs.com';
const api = `${origin}/api/v1/searches/${searchId}/homes`;
const headers = { 'User-Agent': 'RealtiApp/0.2.0 (4; iPhone; iOS 27)', 'X-Realti-App': '0.2.0/4' };
function json(value: unknown, status = 200, extra: HeadersInit = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...extra } });
}

describe('docs/specs/native-apps.md · native homes API client', () => {
  let transport: jest.SpiedFunction<typeof fetch>;
  let cookie: string;
  let cookieReads: number;
  let options: HomesClientOptions;
  beforeEach(() => {
    cookie = 'better-auth.session_token=fixture-one';
    cookieReads = 0;
    options = { origin, headers, getCookie: async () => { cookieReads++; return cookie; } };
    transport = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

  it('loads the native web path with its query and parses the shared response', async () => {
    const data = homesFixture();
    transport.mockResolvedValue(json({ ok: true, data: { ...data, futureField: true }, extraEnvelope: true }));
    const client = createHomesClient(options);
    expect(await client.load(`${root}?q=Main&sort=price-desc`)).toEqual(data);
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`${api}?q=Main&sort=price-desc`);
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal) });
    const sent = new Headers(init?.headers);
    expect(sent.get('cookie')).toBe(cookie);
    expect(sent.get('user-agent')).toBe(headers['User-Agent']);
    expect(sent.get('x-realti-app')).toBe(headers['X-Realti-App']);
    expect(sent.has('origin')).toBe(false);
  });

  it('drops invalid navigation without losing the homes list or blocking the badge-free fallback', async () => {
    const data = homesFixture();
    transport.mockResolvedValue(json({ ok: true, data: { ...data, nav: [{ key: 'homes', label: 'Homes', current: true, href: 'https://evil.test/' }] } }));
    const loaded = await createHomesClient(options).load(root);
    expect(loaded.nav).toBeUndefined();
    expect(loaded.homes).toEqual(data.homes);
  });

  it('refreshes the stored cookie on every request and discards caller cookie and Origin headers', async () => {
    transport.mockImplementation(async () => json({ ok: true, data: homesFixture() }));
    const client = createHomesClient({ ...options, headers: { ...headers, cOoKiE: 'stale-private', oRiGiN: origin } });
    await client.load(root);
    cookie = 'better-auth.session_token=fixture-two';
    await client.load(root);
    expect(cookieReads).toBe(2);
    const first = new Headers(transport.mock.calls[0][1]?.headers);
    const second = new Headers(transport.mock.calls[1][1]?.headers);
    expect(first.get('cookie')).toBe('better-auth.session_token=fixture-one');
    expect(second.get('cookie')).toBe(cookie);
    expect(first.has('origin') || second.has('origin')).toBe(false);
  });

  it.each(['yes', 'maybe', 'no', null] as const)('uses the strict shared quick-vote request for %s', async vote => {
    transport.mockResolvedValue(json({ ok: true, data: { futureField: true } }));
    expect(await createHomesClient(options).vote(searchId, homeId, vote)).toEqual({});
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`${api}/${homeId}/vote`);
    expect(init?.method).toBe(vote === null ? 'DELETE' : 'PUT');
    expect(init?.body).toBe(vote === null ? undefined : JSON.stringify({ vote }));
    expect(new Headers(init?.headers).get('cookie')).toBe(cookie);
    expect(init?.credentials).toBe('omit');
  });

  it('returns single and bulk removal IDs without guessing retry success', async () => {
    transport.mockResolvedValueOnce(json({ ok: true, data: { homeId } }))
      .mockResolvedValueOnce(json({ ok: true, data: { removed: [], kept: [homeId], missing: ['already-gone'] } }))
      .mockResolvedValueOnce(json({ ok: false, code: 'not_found' }, 404));
    const client = createHomesClient(options);
    expect(await client.removeHome(searchId, homeId)).toEqual({ homeId });
    expect(await client.removeHomes(searchId, [homeId, homeId])).toEqual({ removed: [], kept: [homeId], missing: ['already-gone'] });
    expect(transport.mock.calls[1][0]).toBe(api);
    expect(transport.mock.calls[1][1]?.body).toBe(JSON.stringify({ homeIds: [homeId, homeId] }));
    await expect(client.removeHome(searchId, homeId)).rejects.toMatchObject({ status: 404, code: 'not_found', retryAt: 0 });
  });

  it('rejects invalid vote values and more than 500 submitted bulk IDs before fetching', async () => {
    const client = createHomesClient(options);
    await expect(client.vote(searchId, homeId, 'future-vote' as 'yes')).rejects.toMatchObject({ status: 400, code: 'validation' });
    await expect(client.removeHomes(searchId, Array(501).fill(homeId))).rejects.toMatchObject({ status: 400, code: 'validation' });
    expect(transport).not.toHaveBeenCalled();
    transport.mockResolvedValue(json({ ok: true, data: { removed: [homeId], kept: [], missing: [] } }));
    await client.removeHomes(searchId, Array(201).fill(homeId));
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    'https://hostile.example/s/' + searchId, '//hostile.example/s/' + searchId,
    `/s/${searchId}/homes/${homeId}`, `/s/${searchId}/../account`, `/s/${searchId}%2f..%2faccount`,
    `/s/${searchId}\\@hostile.example`, '/account', '/s/bad', api,
  ])('rejects hostile or non-list load paths without reading a cookie: %s', async path => {
    await expect(createHomesClient(options).load(path)).rejects.toMatchObject({ status: 400, code: 'validation' });
    expect(cookieReads).toBe(0);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(['bad', '../account', homeId + '/vote', '//hostile.example', homeId + '?extra=1'])('rejects unsafe mutation URL IDs: %s', async id => {
    const client = createHomesClient(options);
    await expect(client.vote(searchId, id, 'yes')).rejects.toMatchObject({ status: 400 });
    await expect(client.removeHome(id, homeId)).rejects.toMatchObject({ status: 400 });
    await expect(client.removeHomes(id, [homeId])).rejects.toMatchObject({ status: 400 });
    expect(cookieReads).toBe(0);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 409, 500])('preserves a typed HTTP %s refusal without response extras', async status => {
    transport.mockResolvedValue(json({ ok: false, code: 'future_refusal', privateText: 'do-not-show' }, status));
    await expect(createHomesClient(options).load(root)).rejects.toMatchObject({ status, code: 'future_refusal', retryAt: 0, message: fallbackErrorMessage });
  });

  it.each([429, 503])('honors Retry-After seconds for %s and blocks requests until the deadline', async status => {
    jest.useFakeTimers();
    const start = Date.now();
    transport.mockResolvedValueOnce(json({ ok: false, code: status === 429 ? 'auth_rate' : 'limit_unavailable' }, status, { 'retry-after': '2' }))
      .mockResolvedValueOnce(json({ ok: true, data: homesFixture() }));
    const client = createHomesClient(options);
    await expect(client.load(root)).rejects.toMatchObject({ status, retryAt: start + 2000 });
    await expect(client.vote(searchId, homeId, 'yes')).rejects.toMatchObject({ status, retryAt: start + 2000 });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(cookieReads).toBe(1);
    await jest.advanceTimersByTimeAsync(2000);
    expect(await client.load(root)).toEqual(homesFixture());
  });

  it('honors an HTTP-date Retry-After and treats absent or invalid dates as no deadline', async () => {
    jest.useFakeTimers();
    const deadline = Math.ceil(Date.now() / 1000) * 1000 + 10_000;
    transport.mockResolvedValueOnce(json({ ok: false, code: 'auth_rate' }, 429, { 'Retry-After': new Date(deadline).toUTCString() }));
    await expect(createHomesClient(options).load(root)).rejects.toMatchObject({ retryAt: deadline });
    for (const value of ['', 'not-a-date', '-2', '0']) {
      transport.mockResolvedValueOnce(json({ ok: false, code: 'auth_rate' }, 429, { 'Retry-After': value }));
      await expect(createHomesClient(options).load(root)).rejects.toMatchObject({ retryAt: 0 });
    }
  });

  it.each([429, 503])('keeps Retry-After protection when a %s response body is malformed', async status => {
    jest.useFakeTimers();
    const retryAt = Date.now() + 2000;
    transport.mockResolvedValue(new Response('PRIVATE non-JSON response', { status, headers: { 'Retry-After': '2' } }));
    const client = createHomesClient(options);
    await expect(client.load(root)).rejects.toMatchObject({ status: 500, code: 'server_error', retryAt, message: fallbackErrorMessage });
    await expect(client.removeHome(searchId, homeId)).rejects.toMatchObject({ retryAt });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('bounds a fetch that ignores abort at twenty seconds', async () => {
    jest.useFakeTimers();
    transport.mockImplementation(() => new Promise(() => {}));
    const pending = createHomesClient(options).load(root);
    const failure = expect(pending).rejects.toMatchObject({ status: 0, code: 'server_error', retryAt: 0 });
    await jest.advanceTimersByTimeAsync(20_000);
    await failure;
    expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('bounds cookie loading too and never fetches if the cookie arrives after timeout', async () => {
    jest.useFakeTimers();
    let finish!: (value: string) => void;
    const client = createHomesClient({ ...options, getCookie: () => new Promise(resolve => { finish = resolve; }) });
    const failure = expect(client.load(root)).rejects.toMatchObject({ status: 0 });
    await jest.advanceTimersByTimeAsync(20_000);
    await failure;
    finish(cookie);
    await Promise.resolve();
    expect(transport).not.toHaveBeenCalled();
  });

  it('does no work for an already aborted signal and rejects an in-flight stale response', async () => {
    const before = new AbortController();
    before.abort();
    await expect(createHomesClient(options).load(root, before.signal)).rejects.toMatchObject({ status: 0 });
    expect(cookieReads).toBe(0);
    const during = new AbortController();
    let finish!: (response: Response) => void;
    transport.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = createHomesClient(options).load(root, during.signal);
    const failure = expect(pending).rejects.toMatchObject({ status: 0 });
    await Promise.resolve();
    during.abort();
    await failure;
    finish(json({ ok: true, data: homesFixture() }));
    expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('uses generic network failures and marks only sent mutations uncertain', async () => {
    transport.mockRejectedValue(new Error('PRIVATE cookie=do-not-show'));
    const client = createHomesClient(options);
    await expect(client.load(root)).rejects.toMatchObject({ status: 0, code: 'server_error' });
    await expect(client.vote(searchId, homeId, 'yes')).rejects.toMatchObject({ status: 0, uncertain: true });
    await expect(client.removeHome(searchId, homeId)).rejects.toMatchObject({ status: 0, uncertain: true });
    await expect(client.removeHomes(searchId, [homeId])).rejects.toMatchObject({ status: 0, uncertain: true });
    const aborted = new AbortController(); aborted.abort();
    await expect(client.removeHome(searchId, homeId, aborted.signal)).rejects.toMatchObject({ uncertain: false });
  });

  it.each([null, { ok: true }, { ok: true, data: { homes: [] } }, { ok: false, code: 1 }])('rejects a malformed envelope with generic server failure: %j', async body => {
    transport.mockResolvedValue(json(body));
    const error = await createHomesClient(options).load(root).catch(value => value);
    expect(error).toBeInstanceOf(HomesFailure);
    expect(error).toMatchObject({ status: 500, code: 'server_error', message: fallbackErrorMessage });
  });

  it('rejects invalid JSON without exposing it and marks malformed mutation success uncertain', async () => {
    transport.mockResolvedValueOnce(new Response('PRIVATE invalid JSON'))
      .mockResolvedValueOnce(json({ ok: true, data: { homeId: 1 } }));
    await expect(createHomesClient(options).load(root)).rejects.toMatchObject({ status: 500, message: fallbackErrorMessage });
    await expect(createHomesClient(options).removeHome(searchId, homeId)).rejects.toMatchObject({ status: 500, uncertain: true });
  });

  it('attaches private-photo credentials only to exact-origin photo ID routes', async () => {
    const client = createHomesClient(options);
    for (const url of [`/api/photos/${homeId}`, `${origin}/api/photos/${homeId}`]) {
      const source = await client.photoSource(url);
      expect(source.uri).toBe(`${origin}/api/photos/${homeId}`);
      expect(new Headers(source.headers).get('cookie')).toBe(cookie);
    }
    expect(cookieReads).toBe(2);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    'https://photos.zillowstatic.com/photo.jpg', `https://hostile.example/api/photos/${homeId}`,
    `//hostile.example/api/photos/${homeId}`, `https://realti-beta.jondevs.com.hostile.example/api/photos/${homeId}`,
    `https://realti-beta.jondevs.com:444/api/photos/${homeId}`, `/api/photos/${homeId}/extra`,
    '/account', '/api/photos/not-a-uuid', `/api/photos/${homeId}?redirect=https://hostile.example`,
  ])('keeps every other photo URL free of cookies and caller headers: %s', async url => {
    const source = await createHomesClient({ ...options, headers: { ...headers, Cookie: 'private-caller-cookie' } }).photoSource(url);
    expect(source.headers).toBeUndefined();
    expect(cookieReads).toBe(0);
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(['javascript:alert(1)', 'data:image/png;base64,secret', `https://user:password@realti-beta.jondevs.com/api/photos/${homeId}`])('refuses unsafe photo schemes and URL credentials: %s', async url => {
    await expect(createHomesClient(options).photoSource(url)).rejects.toMatchObject({ status: 400 });
    expect(cookieReads).toBe(0);
  });
});
