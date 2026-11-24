import { expoClient } from '@better-auth/expo/client';
import { createAuthClient } from 'better-auth/client';
import { Passkey, type PasskeyCreateRequest, type PasskeyGetRequest } from 'react-native-passkey';
import { signInCopy } from '../../../lib/copy/rest';
import { errorMessage, fallbackErrorMessage } from '../../../lib/errors';
import { signInCodeError } from '../../../lib/native/sign-in-errors';
import { minNativeApi } from '../config/servers';
import { safeCallbackPath } from '../shell/paths';
import { SessionExpired, SignInFailure, type AuthGateway } from './session';
import { clearSession, initializeInstall, storage } from './storage';
import { ShellFailure } from '../shell/errors';
import { playHaptic } from '../shell/haptics';
import { ConfirmationRequired } from './passkeys';
export type RegistrationIdentity = { email: string; token: string };

function loadFailure(status?: number) {
  return new ShellFailure(status && status >= 500 && status <= 599 ? 'server' : 'unreachable');
}

type Options = { serverOrigin: string; version: string; build: string; ios: string; fetcher?: typeof fetch };
export function createNativeAuth(options: Options) {
  const { serverOrigin: origin, version, build, ios } = options;
  const headers = { 'User-Agent': `RealtiApp/${version} (${build}; iPhone; iOS ${ios})`, 'X-Realti-App': `${version}/${build}` };
  const client = createAuthClient({
    baseURL: origin,
    plugins: [expoClient({ scheme: 'realti', storagePrefix: 'realti', storage })],
    fetchOptions: { headers, credentials: 'omit', timeout: 20_000, retry: 0, ...(options.fetcher ? { customFetchImpl: options.fetcher } : {}) },
  });
  const gateway = {
    async initialize() {
      await initializeInstall(origin);
      const result = await client.$fetch<{ nativeApi: number; minAppBuild: number }>(`${origin}/api/version`).catch(() => { throw new ShellFailure('unreachable'); });
      if (result.error || !result.data || !Number.isInteger(result.data.nativeApi) || !Number.isInteger(result.data.minAppBuild)) throw loadFailure(result.error?.status);
      if (result.data.nativeApi < minNativeApi) throw new ShellFailure('serverUpdate');
      if (Number(build) < result.data.minAppBuild) throw new ShellFailure('appUpdate');
    },
    async hasSession() {
      const result = await client.getSession({ query: { disableCookieCache: true } }).catch(() => { throw loadFailure(); });
      if (result.error) {
        if (result.error.status === 401) return false;
        throw loadFailure(result.error.status);
      }
      return Boolean(result.data?.session);
    },
    clear: clearSession,
    async handoff(to: string) {
      let result = await client.$fetch<{ token: string }>(`${origin}/api/native/handoff`, { method: 'POST' }).catch(() => { throw loadFailure(); });
      if (result.error?.status === 401) {
        if (await gateway.hasSession()) result = await client.$fetch<{ token: string }>(`${origin}/api/native/handoff`, { method: 'POST' });
        if (result.error?.status === 401) await clearSession();
      }
      if (result.error?.status === 401) throw new SignInFailure(fallbackErrorMessage);
      if (result.error || !result.data?.token) throw loadFailure(result.error?.status);
      return {
        uri: `${origin}/api/native/handoff?to=${encodeURIComponent(safeCallbackPath(to, origin))}`,
        headers: { 'X-Realti-Handoff': result.data.token, 'X-Realti-App': headers['X-Realti-App'] },
      };
    },
    async verifyLink(token: string) {
      const result = await client.$fetch<{ ok?: boolean; code?: string }, { code?: string }>('/magic-link/verify', {
        // Query parameters are not rewritten to realti:// by expoClient.
        query: { token, errorCallbackURL: '/api/native/sign-in/link-error' },
      });
      if (result.error || result.data?.ok === false) {
        throw new SignInFailure(signInCopy.linkError(result.error?.code ?? result.data?.code ?? 'unknown') ?? fallbackErrorMessage);
      }
      void playHaptic('success');
    },
    async requestEmail(email: string) {
      const result = await client.$fetch<{ ok: boolean; code: string }, { code?: string }>(`${origin}/api/native/sign-in/email`, { method: 'POST', body: { email } });
      const code = result.data?.code ?? result.error?.code;
      if (code === 'no_access' || code === 'validation') throw new SignInFailure(errorMessage(code));
      if (result.error && !result.error.status) throw new SignInFailure(fallbackErrorMessage);
      // The server deliberately treats capped/failed sends as check_email.
      if (result.error || !result.data?.ok) throw new SignInFailure(fallbackErrorMessage);
    },
    async verifyCode(email: string, otp: string) {
      if (!/^\d{6}$/.test(otp)) { void playHaptic('error'); throw new SignInFailure(errorMessage('code_invalid')); }
      const result = await client.$fetch<unknown, { code?: string }>('/sign-in/email-otp', { method: 'POST', body: { email, otp } });
      if (result.error) {
        const code = signInCodeError(result.error.code);
        if (code === 'code_invalid' || code === 'code_expired') void playHaptic('error');
        throw new SignInFailure(errorMessage(code));
      }
      void playHaptic('success');
    },
    async registrationIdentity(): Promise<RegistrationIdentity> {
      const result = await client.getSession({ query: { disableCookieCache: true } });
      if (result.error?.status === 401 || !result.error && !result.data?.session) throw new SessionExpired();
      if (result.error || !result.data?.session || !result.data.user.email) throw new SignInFailure(fallbackErrorMessage);
      return { email: result.data.user.email, token: result.data.session.token };
    },
    async revokePreviousSession(token: string) {
      const result = await client.revokeSession({ token });
      if (result.error?.status === 401) throw new SessionExpired();
      if (result.error) throw new SignInFailure(fallbackErrorMessage);
    },
    async registerPasskey(): Promise<boolean> {
      try {
        // The server's freshSessionMiddleware is the authority for freshAge.
        const options = await client.$fetch<PasskeyCreateRequest, { code?: string }>('/passkey/generate-register-options', { method: 'GET' });
        if (options.error?.status === 401) throw new SessionExpired();
        if (options.error?.code === 'SESSION_NOT_FRESH') throw new ConfirmationRequired();
        if (options.error || !options.data) throw new SignInFailure(errorMessage('passkey_failed'));
        const response = await Passkey.create(options.data);
        const result = await client.$fetch<unknown, { code?: string }>('/passkey/verify-registration', { method: 'POST', body: { response } });
        if (result.error?.status === 401) throw new SessionExpired();
        if (result.error?.code === 'SESSION_NOT_FRESH') throw new ConfirmationRequired();
        if (result.error) throw new SignInFailure(errorMessage('passkey_failed'));
        return true;
      } catch (error) {
        const kind = typeof error === 'object' && error !== null && 'error' in error ? error.error : null;
        if (kind === 'UserCancelled' || kind === 'Interrupted') return false;
        if (error instanceof ConfirmationRequired || error instanceof SignInFailure) throw error;
        throw new SignInFailure(errorMessage('passkey_failed'));
      }
    },
    async signInWithPasskey(): Promise<boolean> {
      try {
        const options = await client.$fetch<PasskeyGetRequest>('/passkey/generate-authenticate-options', { method: 'GET' });
        if (options.error || !options.data) throw new SignInFailure(errorMessage('passkey_failed'));
        const response = await Passkey.get(options.data);
        const result = await client.$fetch<unknown, { code?: string }>('/passkey/verify-authentication', { method: 'POST', body: { response } });
        if (result.error) {
          const unknown = result.error.code === 'PASSKEY_NOT_FOUND';
          throw new SignInFailure(errorMessage(unknown ? 'passkey_unknown' : 'passkey_failed'));
        }
        void playHaptic('success');
        return true;
      } catch (error) {
        const kind = typeof error === 'object' && error !== null && 'error' in error ? error.error : null;
        if (kind === 'UserCancelled' || kind === 'Interrupted') return false;
        if (error instanceof SignInFailure) throw error;
        throw new SignInFailure(errorMessage(kind === 'NoCredentials' ? 'passkey_unknown' : 'passkey_failed'));
      }
    },
  } satisfies AuthGateway & Record<string, unknown>;
  return gateway;
}
export type NativeAuth = ReturnType<typeof createNativeAuth>;
