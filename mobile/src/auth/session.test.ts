import { SessionController, type AuthGateway } from './session';
import { ShellFailure } from '../shell/errors';
import { playHaptic } from '../shell/haptics';

jest.mock('../shell/haptics', () => ({ playHaptic: jest.fn() }));

const origin = 'https://realti-beta.jondevs.com';
function setup(signedIn = true) {
  const gateway: jest.Mocked<AuthGateway> = {
    initialize: jest.fn().mockResolvedValue(undefined),
    hasSession: jest.fn().mockResolvedValue(signedIn),
    handoff: jest.fn().mockImplementation(async to => ({ uri: `${origin}/api/native/handoff?to=${encodeURIComponent(to)}`, headers: { 'X-Realti-Handoff': 'once' } })),
    clear: jest.fn().mockResolvedValue(undefined),
    verifyLink: jest.fn().mockResolvedValue(undefined),
  };
  return { gateway, session: new SessionController(gateway, origin) };
}

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.mocked(playHaptic).mockClear(); });
  it('plays success once only after a native sign-in handoff succeeds', async () => {
    const { session, gateway } = setup(false);
    await session.start();
    let finish!: (source: { uri: string; headers: Record<string, string> }) => void;
    gateway.handoff.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const signingIn = session.authenticated();
    const reconnect = session.retry();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(playHaptic).not.toHaveBeenCalled();
    finish({ uri: `${origin}/api/native/handoff`, headers: { 'X-Realti-Handoff': 'fresh' } });
    await Promise.all([signingIn, reconnect]);
    expect(playHaptic).not.toHaveBeenCalled();
    session.pageCommitted(session.snapshot().source!);
    session.pageCommitted(session.snapshot().source!);
    expect(jest.mocked(playHaptic).mock.calls).toEqual([['success']]);
  });
  it('plays no success for a failed handoff, cold session restore or cookie recovery', async () => {
    const first = setup();
    await first.session.start();
    await first.session.retry();
    await first.session.unauthorized();
    expect(playHaptic).not.toHaveBeenCalled();
    first.gateway.handoff.mockRejectedValueOnce(new Error('unreachable'));
    await first.session.authenticated();
    expect(playHaptic).not.toHaveBeenCalled();
  });
  it('renews a failed handoff token and waits for the current source to commit before sign-in feedback', async () => {
    const { session, gateway } = setup(false);
    await session.start();
    gateway.hasSession.mockResolvedValue(true);
    gateway.handoff.mockResolvedValueOnce({ uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': 'used' } })
      .mockResolvedValueOnce({ uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': 'fresh' } });
    await session.authenticated();
    const first = session.snapshot().source!;
    await session.retry();
    const renewed = session.snapshot().source!;
    expect(renewed.headers['X-Realti-Handoff']).toBe('fresh');
    expect(gateway.handoff).toHaveBeenCalledTimes(2);
    session.pageCommitted(first);
    expect(playHaptic).not.toHaveBeenCalled();
    session.pageCommitted(renewed);
    expect(jest.mocked(playHaptic).mock.calls).toEqual([['success']]);
  });
  it('plays success after an email-link sign-in, but not when a signed-in app ignores the token', async () => {
    const signedOut = setup(false);
    await signedOut.session.start(`${origin}/app/sign-in?token=valid`);
    expect(playHaptic).not.toHaveBeenCalled();
    signedOut.session.pageCommitted(signedOut.session.snapshot().source!);
    expect(jest.mocked(playHaptic).mock.calls).toEqual([['success']]);
    jest.mocked(playHaptic).mockClear();
    await setup(true).session.start(`${origin}/app/sign-in?token=ignored`);
    expect(playHaptic).not.toHaveBeenCalled();
  });
  it('returns to native sign-in for a real sign-out immediately after handoff', async () => {
    const { session, gateway } = setup();
    await session.start();
    gateway.hasSession.mockResolvedValueOnce(false);
    await session.login('/');
    expect(session.snapshot()).toMatchObject({ status: 'signed-out', source: null });
    expect(session.snapshot().shellError).toBeUndefined();
  });
  it('shows the dedicated sign-in error for login within ten seconds of handoff and signs in again on request', async () => {
    jest.useFakeTimers();
    try {
      const { session, gateway } = setup();
      await session.start();
      jest.advanceTimersByTime(9_999);
      await session.login('/account');
      expect(session.snapshot().shellError).toBe('signIn');
      expect(gateway.handoff).toHaveBeenCalledTimes(1);
      await session.signInAgain();
      expect(session.snapshot()).toMatchObject({ status: 'signed-out', source: null });
      expect(session.snapshot().shellError).toBeUndefined();
    } finally { jest.useRealTimers(); }
  });

  it.each(['serverUpdate', 'appUpdate', 'server', 'unreachable'] as const)('preserves %s as a dedicated error and permits retry', async kind => {
    const { session, gateway } = setup();
    gateway.initialize.mockRejectedValueOnce(new ShellFailure(kind));
    await session.start();
    expect(session.snapshot().shellError).toBe(kind);
    await session.retry();
    expect(session.snapshot().status).toBe('signed-in');
    expect(gateway.initialize).toHaveBeenCalledTimes(2);
  });
  it('hands off on cold start and login, never per ordinary page', async () => {
    const { session, gateway } = setup();
    await session.start();
    expect(gateway.initialize).toHaveBeenCalledTimes(1);
    expect(gateway.handoff).toHaveBeenCalledWith('/');
    expect(session.snapshot().status).toBe('signed-in');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_001);
    await session.login('/s/abc');
    clock.mockRestore();
    expect(gateway.handoff).toHaveBeenLastCalledWith('/s/abc');
  });

  it('keeps an incoming invite through native sign-in and clears expired Keychain data', async () => {
    const { session, gateway } = setup(false);
    await session.start(`${origin}/invite/abc`);
    expect(gateway.clear).toHaveBeenCalled();
    expect(session.snapshot().status).toBe('signed-out');
    expect(gateway.handoff).not.toHaveBeenCalled();
    await session.authenticated();
    expect(gateway.handoff).toHaveBeenCalledWith('/invite/abc');
  });

  it('opens incoming pages in the existing signed-in web view without another handoff', async () => {
    const { session, gateway } = setup();
    await session.start();
    const source = session.snapshot().source;
    await session.incoming(`${origin}/invite/next`);
    expect(gateway.handoff).toHaveBeenCalledTimes(1);
    expect(session.snapshot()).toMatchObject({ status: 'signed-in', navigation: { url: `${origin}/invite/next` } });
    expect(session.snapshot().source).toBe(source);
    const first = session.snapshot().navigation;
    session.recordPage('/account');
    await session.incoming(`${origin}/invite/next`);
    expect(session.snapshot().navigation).not.toBe(first);
    expect(session.snapshot().source).toBe(source);
    await session.incoming(`${origin}/app/sign-in?token=ignored`);
    expect(gateway.verifyLink).not.toHaveBeenCalled();
    expect(session.snapshot().navigation?.url).toBe(`${origin}/`);
    expect(session.snapshot().source).toBe(source);
  });

  it('verifies an incoming email token only while signed out', async () => {
    const first = setup(false);
    await first.session.start(`${origin}/app/sign-in?token=secret`);
    expect(first.gateway.verifyLink).toHaveBeenCalledWith('secret');
    expect(first.gateway.handoff).toHaveBeenCalledWith('/');
    const second = setup(true);
    await second.session.start(`${origin}/app/sign-in?token=ignored`);
    expect(second.gateway.verifyLink).not.toHaveBeenCalled();
    expect(second.gateway.handoff).toHaveBeenCalledWith('/');
  });

  it('checks the native session once on a 401, then clears it if it has expired', async () => {
    const { session, gateway } = setup();
    await session.start();
    gateway.hasSession.mockResolvedValue(false).mockClear();
    await session.unauthorized();
    expect(gateway.hasSession).toHaveBeenCalledTimes(1);
    expect(gateway.clear).toHaveBeenCalled();
    expect(session.snapshot()).toMatchObject({ status: 'signed-out', source: null });
  });

  it('ignores stale handoffs after a newer incoming URL', async () => {
    const { session, gateway } = setup();
    let finish!: (source: { uri: string; headers: Record<string, string> }) => void;
    gateway.handoff.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = session.start();
    await new Promise(resolve => setTimeout(resolve, 0));
    await session.incoming(`${origin}/invite/new`);
    finish({ uri: 'old', headers: {} });
    await first;
    expect(session.snapshot().source?.uri).toContain('invite%2Fnew');
  });

  it('keeps a warm email token until the real native session has been checked', async () => {
    const { session, gateway } = setup();
    await session.start();
    gateway.hasSession.mockResolvedValue(false);
    await session.incoming(`${origin}/app/sign-in?token=valid-after-revocation`);
    expect(gateway.verifyLink).toHaveBeenCalledWith('valid-after-revocation');
    expect(gateway.handoff).toHaveBeenCalledTimes(2);
    expect(session.snapshot().status).toBe('signed-in');
  });

  it('requires successful compatibility initialization before completing native authentication', async () => {
    const { session, gateway } = setup(false);
    gateway.initialize.mockRejectedValue(new Error('incompatible'));
    await session.start();
    await session.authenticated();
    expect(gateway.handoff).not.toHaveBeenCalled();
    expect(session.snapshot().status).toBe('signed-out');
  });

  it('blocks native sign-in requests while compatibility initialization fails', async () => {
    const { session, gateway } = setup(false);
    gateway.initialize.mockRejectedValue(new Error('incompatible'));
    await session.start();
    const send = jest.fn().mockResolvedValue(undefined);
    await expect(session.whenReady(send)).rejects.toThrow('incompatible');
    expect(send).not.toHaveBeenCalled();
  });
});
