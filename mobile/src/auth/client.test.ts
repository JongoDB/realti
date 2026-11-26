import * as SecureStore from 'expo-secure-store';
import { createNativeAuth } from './client';
import { Passkey } from 'react-native-passkey';
import { ShellFailure } from '../shell/errors';
import { playHaptic } from '../shell/haptics';
import { ConfirmationRequired } from './passkeys';
import { SessionExpired } from './session';

jest.mock('../shell/haptics', () => ({ playHaptic: jest.fn() }));

jest.mock('react-native/Libraries/Settings/Settings', () => ({ __esModule: true, default: { get: jest.fn(), set: jest.fn() } }));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 5,
    getItem: jest.fn((key: string) => values.get(key) ?? null),
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    setItem: jest.fn((key: string, value: string) => { values.set(key, value); }),
    setItemAsync: jest.fn(async (key: string, value: string) => { values.set(key, value); }),
    deleteItemAsync: jest.fn(async (key: string) => { values.delete(key); }),
  };
});
jest.mock('react-native-passkey', () => ({ Passkey: { isSupported: () => true, get: jest.fn(), create: jest.fn() } }));
jest.mock('expo-linking', () => ({ createURL: (path: string, options: { scheme: string }) => `${options.scheme}://${path}` }));
jest.mock('expo-constants', () => {
  const actual = jest.requireActual('expo-constants');
  return { ...actual, __esModule: true, default: { ...actual.default, expoConfig: { scheme: 'realti' } } };
});

const origin = 'https://realti-beta.jondevs.com';
describe('docs/specs/native-apps.md', () => {
  // expoClient's nanostore schedules a one-second unmount cleanup on getSession.
  // Flush its real lifecycle under fake time so no store timers escape the test.
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(async () => { await jest.runOnlyPendingTimersAsync(); jest.useRealTimers(); });

  it('requires native API 2 for the native homes screen', async () => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () =>
      new Response(JSON.stringify({ nativeApi: 1, minAppBuild: 0 }), { headers: { 'content-type': 'application/json' } }) });
    await expect(auth.initialize()).rejects.toEqual(new ShellFailure('serverUpdate'));
  });

  it('exposes app identity headers and the live Expo cookie for native API and photos', async () => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () =>
      new Response(JSON.stringify({ user: { id: 'u' } }), { headers: { 'content-type': 'application/json', 'set-cookie': 'better-auth.session_token=homes-fixture; Path=/; Max-Age=3600; HttpOnly' } }) });
    await auth.verifyCode('buyer@example.test', '123456');
    expect(auth.headers).toEqual({ 'User-Agent': 'RealtiApp/0.2.0 (4; iPhone; iOS 27)', 'X-Realti-App': '0.2.0/4' });
    expect(await auth.getCookie()).toContain('better-auth.session_token=homes-fixture');
    await auth.clear();
    expect(await auth.getCookie()).not.toContain('homes-fixture');
  });

  describe('docs/specs/ci-hardening.md · RLT-30 native limit feedback', () => {
    describe.each([
      ['auth_rate', 61, 'Too many sign-in attempts. Try again in 2 minutes.'],
      ['email_rate', 1, 'You’ve requested five sign-in emails in an hour. Use the latest email or try again in 1 minute.'],
      ['limit_unavailable', undefined, 'We couldn’t check the limit. Try again in a few minutes.'],
    ] as const)('session transport %s', (code, retryAfter, message) => {
      it.each(['hasSession', 'registrationIdentity', 'revokePreviousSession'] as const)('preserves limit feedback from %s without clearing the session', async method => {
        jest.mocked(SecureStore.deleteItemAsync).mockClear();
        const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response(JSON.stringify({ code, retryAfter }), { status: code === 'limit_unavailable' ? 503 : 429, headers: { 'content-type': 'application/json' } }) });
        const operation = method === 'revokePreviousSession' ? auth.revokePreviousSession('old') : auth[method]();
        await expect(operation).rejects.toThrow(message);
        expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
      });
    });

    it.each([
      ['auth_rate', 61, 'Too many sign-in attempts. Try again in 2 minutes.'],
      ['email_rate', 1, 'You’ve requested five sign-in emails in an hour. Use the latest email or try again in 1 minute.'],
      ['limit_unavailable', undefined, 'We couldn’t check the limit. Try again in a few minutes.'],
    ] as const)('preserves %s feedback through every native auth transport', async (code, retryAfter, message) => {
      jest.mocked(playHaptic).mockClear();
      const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response(JSON.stringify({ code, retryAfter }), { status: code === 'limit_unavailable' ? 503 : 429, headers: { 'content-type': 'application/json' } }) });
      await expect(auth.requestEmail('buyer@example.test')).rejects.toThrow(message);
      await expect(auth.verifyCode('buyer@example.test', '123456')).rejects.toThrow(message);
      await expect(auth.verifyLink('once')).rejects.toThrow(message);
      await expect(auth.signInWithPasskey()).rejects.toThrow(message);
      await expect(auth.registerPasskey()).rejects.toThrow(message);
      expect(playHaptic).not.toHaveBeenCalled();
    });
  });

  it('preserves unauthorized passkey responses for the native session recheck', async () => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response('{"code":"UNAUTHORIZED"}', { status: 401, headers: { 'content-type': 'application/json' } }) });
    expect(await auth.hasSession()).toBe(false);
    await expect(auth.registerPasskey()).rejects.toBeInstanceOf(SessionExpired);
    await expect(auth.registrationIdentity()).rejects.toBeInstanceOf(SessionExpired);
    await expect(auth.revokePreviousSession('old')).rejects.toBeInstanceOf(SessionExpired);
  });

  it('shows unreachable after twenty seconds with no response from the version endpoint', async () => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }) });
    const failure = expect(auth.initialize()).rejects.toEqual(new ShellFailure('unreachable'));
    await jest.advanceTimersByTimeAsync(20_000);
    await failure;
  });
  it('classifies failed native session and handoff loads as server errors', async () => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }) });
    await expect(auth.hasSession()).rejects.toEqual(new ShellFailure('server'));
    await expect(auth.handoff('/')).rejects.toEqual(new ShellFailure('server'));
  });
  it('defers stale sessions to confirmation without opening the native passkey prompt', async () => {
    jest.mocked(Passkey.create).mockClear();
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response(JSON.stringify({ code: 'SESSION_NOT_FRESH' }), { status: 403, headers: { 'content-type': 'application/json' } }) });
    await expect(auth.registerPasskey()).rejects.toBeInstanceOf(ConfirmationRequired);
    expect(Passkey.create).not.toHaveBeenCalled();
  });

  it('leaves success feedback to the completed handoff and plays error only for wrong or expired codes', async () => {
    jest.mocked(playHaptic).mockClear();
    let code: string | null = null;
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response(JSON.stringify(code ? { code } : { user: { id: 'u' } }), { status: code ? 400 : 200, headers: { 'content-type': 'application/json' } }) });
    await auth.verifyCode('buyer@example.test', '123456');
    code = 'INVALID_OTP'; await expect(auth.verifyCode('buyer@example.test', '000000')).rejects.toThrow();
    code = 'OTP_EXPIRED'; await expect(auth.verifyCode('buyer@example.test', '000000')).rejects.toThrow();
    code = 'UNKNOWN'; await expect(auth.verifyCode('buyer@example.test', '000000')).rejects.toThrow();
    expect(jest.mocked(playHaptic).mock.calls).toEqual([['error'], ['error']]);
  });
  it.each([
    [{ nativeApi: 0, minAppBuild: 0 }, 200, 'serverUpdate'],
    [{ nativeApi: 2, minAppBuild: 5 }, 200, 'appUpdate'],
    [{ nativeApi: 1, minAppBuild: 0 }, 503, 'server'],
    [{}, 200, 'unreachable'],
  ] as const)('maps compatibility %j / %s to the native %s view', async (body, status, kind) => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }) });
    await expect(auth.initialize()).rejects.toEqual(new ShellFailure(kind));
  });

  it('registers a native passkey using the challenge cookie and lets the server enforce freshAge', async () => {
    const challenge = { challenge: 'new', rp: { id: 'realti-beta.jondevs.com', name: 'Realti' }, user: { id: 'u', name: 'buyer@example.test', displayName: 'Buyer' }, pubKeyCredParams: [{ alg: -7, type: 'public-key' as const }] };
    const credential = { id: 'credential', type: 'public-key', rawId: 'credential', response: { attestationObject: 'attestation', clientDataJSON: 'data' } };
    jest.mocked(Passkey.create).mockResolvedValue(credential);
    const requests: { url: string; init?: RequestInit }[] = [];
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async (url, init) => {
      requests.push({ url: String(url), init });
      return String(url).endsWith('generate-register-options')
        ? new Response(JSON.stringify(challenge), { headers: { 'content-type': 'application/json', 'set-cookie': 'better-auth-passkey=register-cookie; Max-Age=300; Path=/; HttpOnly' } })
        : new Response(JSON.stringify({ id: 'saved' }), { headers: { 'content-type': 'application/json' } });
    } });
    expect(await auth.registerPasskey()).toBe(true);
    expect(Passkey.create).toHaveBeenCalledWith(challenge);
    expect(requests[1].url).toBe(`${origin}/api/auth/passkey/verify-registration`);
    expect(new Headers(requests[1].init?.headers).get('cookie')).toContain('better-auth-passkey=register-cookie');
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ response: credential });
  });
  it('uses the real expoClient cookie transport for OTP and handoff without the iOS cookie jar', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const fetcher = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('/sign-in/email-otp')) return new Response(JSON.stringify({ user: { id: 'u' } }), {
        headers: { 'content-type': 'application/json', 'set-cookie': 'better-auth.session_token=secret; Path=/; Max-Age=3600; HttpOnly' },
      });
      return new Response(JSON.stringify({ token: 'once' }), { headers: { 'content-type': 'application/json' } });
    });
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27.0', fetcher });
    await auth.verifyCode('buyer@example.test', '123456');
    const source = await auth.handoff('/invite/abc');
    expect(source).toEqual({ uri: `${origin}/api/native/handoff?to=%2Finvite%2Fabc`, headers: {
      'X-Realti-Handoff': 'once', 'X-Realti-App': '0.2.0/4',
    } });
    expect(requests.map(request => request.url)).toEqual([`${origin}/api/auth/sign-in/email-otp`, `${origin}/api/native/handoff`]);
    for (const { init } of requests) {
      expect(init?.credentials).toBe('omit');
      const headers = new Headers(init?.headers);
      expect(headers.get('X-Realti-App')).toBe('0.2.0/4');
      expect(headers.get('User-Agent')).toBe('RealtiApp/0.2.0 (4; iPhone; iOS 27.0)');
      expect(headers.get('origin')).toBeNull();
    }
    expect(new Headers(requests[1].init?.headers).get('cookie')).toContain('better-auth.session_token=secret');
    for (const call of jest.mocked(SecureStore.setItemAsync).mock.calls) expect(call[2]).toEqual({ keychainAccessible: 5 });
  });

  it.each([
    ['INVALID_OTP', "That code isn't right. Check the email and try again."],
    ['OTP_EXPIRED', 'That code expired. Send a new email.'],
    ['TOO_MANY_ATTEMPTS', 'That code expired. Send a new email.'],
    ['UNKNOWN', 'Something went wrong. Try again.'],
  ])('maps OTP error %s through the shared pure mapper', async (code, message) => {
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async () => new Response(JSON.stringify({ code }), { status: 400, headers: { 'content-type': 'application/json' } }) });
    await expect(auth.verifyCode('buyer@example.test', '123456')).rejects.toThrow(message);
  });

  it('round trips the challenge cookie through native passkey authentication', async () => {
    const challenge = { challenge: 'challenge', rpId: 'realti-beta.jondevs.com' };
    const response = { id: 'credential', type: 'public-key', response: { authenticatorData: 'data', clientDataJSON: 'client', signature: 'sig' } };
    jest.mocked(Passkey.get).mockResolvedValue(response);
    const requests: { url: string; init?: RequestInit }[] = [];
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async (url, init) => {
      requests.push({ url: String(url), init });
      return String(url).endsWith('/generate-authenticate-options')
        ? new Response(JSON.stringify(challenge), { headers: { 'content-type': 'application/json', 'set-cookie': 'better-auth-passkey=challenge-cookie; Max-Age=300; Path=/; HttpOnly' } })
        : new Response(JSON.stringify({ user: { id: 'u' } }), { headers: { 'content-type': 'application/json' } });
    } });
    expect(await auth.signInWithPasskey()).toBe(true);
    expect(Passkey.get).toHaveBeenCalledWith(challenge);
    expect(requests[1].url).toBe(`${origin}/api/auth/passkey/verify-authentication`);
    expect(new Headers(requests[1].init?.headers).get('cookie')).toContain('better-auth-passkey=challenge-cookie');
    expect(new Headers(requests[1].init?.headers).get('expo-origin')).toBe('realti://');
    expect(JSON.parse(String(requests[1].init?.body))).toEqual({ response });
  });

  it('keeps magic-link callbacks in the query and maps redirected JSON link failures', async () => {
    const requests: string[] = [];
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async url => {
      requests.push(String(url));
      return new Response(JSON.stringify({ ok: false, code: 'INVALID_TOKEN' }), { headers: { 'content-type': 'application/json' } });
    } });
    await expect(auth.verifyLink('once')).rejects.toThrow('That link expired. Send a new one.');
    const url = new URL(requests[0]);
    expect(url.searchParams.get('errorCallbackURL')).toBe('/api/native/sign-in/link-error');
    expect(url.searchParams.has('callbackURL')).toBe(false);
    expect(url.href).not.toContain('realti%3A');
  });

  it('rechecks and clears the native session when it expires between checking and handoff', async () => {
    const requests: string[] = [];
    const auth = createNativeAuth({ serverOrigin: origin, version: '0.2.0', build: '4', ios: '27', fetcher: async url => {
      requests.push(String(url));
      return String(url).includes('/get-session')
        ? new Response('null', { headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ code: 'unauthenticated' }), { status: 401, headers: { 'content-type': 'application/json' } });
    } });
    jest.mocked(SecureStore.deleteItemAsync).mockClear();
    await expect(auth.handoff('/')).rejects.toThrow('Something went wrong. Try again.');
    expect(requests.filter(url => url.includes('/get-session'))).toHaveLength(1);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('realti_cookie', { keychainAccessible: 5 });
  });
});
