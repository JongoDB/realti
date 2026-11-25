import { beginRegistration, ConfirmationRequired, confirmRegistration } from './passkeys';
import { SessionController, type HandoffSource } from './session';
import { playHaptic } from '../shell/haptics';

jest.mock('../shell/haptics', () => ({ playHaptic: jest.fn() }));

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.mocked(playHaptic).mockClear(); });
  const identity = { email: 'buyer@example.test', token: 'old-session' };
  function setup() {
    const steps: string[] = [];
    const auth = {
      registerPasskey: jest.fn(async () => { steps.push('register'); return true; }),
      registrationIdentity: jest.fn(async () => identity),
      verifyCode: jest.fn(async () => { steps.push('verify'); }),
      revokePreviousSession: jest.fn(async () => { steps.push('revoke'); }),
    };
    const session = { authenticated: jest.fn(async () => { steps.push('handoff'); }), signInAgain: jest.fn(async () => {}), snapshot: () => ({ status: 'signed-in' }) };
    return { auth, session, steps };
  }
  it('registers fresh sessions directly and requests confirmation only when the server requires it', async () => {
    const { auth } = setup();
    expect(await beginRegistration(auth)).toEqual({ kind: 'added' });
    expect(auth.registrationIdentity).not.toHaveBeenCalled();
    auth.registerPasskey.mockRejectedValueOnce(new ConfirmationRequired());
    expect(await beginRegistration(auth)).toEqual({ kind: 'confirm', identity });
    auth.registerPasskey.mockResolvedValueOnce(false);
    expect(await beginRegistration(auth)).toEqual({ kind: 'cancelled' });
  });
  it('discards both client sessions if revocation fails after OTP creates a new native session', async () => {
    const { auth, session } = setup();
    auth.revokePreviousSession.mockRejectedValueOnce(new Error('server down'));
    await expect(confirmRegistration(auth, session, identity, '123456')).rejects.toThrow('server down');
    expect(session.signInAgain).toHaveBeenCalledTimes(1);
    expect(session.authenticated).not.toHaveBeenCalled();
    expect(auth.registerPasskey).not.toHaveBeenCalled();
  });
  it('verifies the fixed email, revokes the old session, hands off, then registers', async () => {
    const { auth, session, steps } = setup();
    expect(await confirmRegistration(auth, session, identity, '123456')).toBe(true);
    expect(auth.verifyCode).toHaveBeenCalledWith(identity.email, '123456');
    expect(auth.revokePreviousSession).toHaveBeenCalledWith('old-session');
    expect(steps).toEqual(['verify', 'revoke', 'handoff', 'register']);
  });
  it('leaves the old session and passkeys alone on a wrong code', async () => {
    const { auth, session } = setup();
    auth.verifyCode.mockRejectedValueOnce(new Error('wrong code'));
    await expect(confirmRegistration(auth, session, identity, '000000')).rejects.toThrow('wrong code');
    expect(auth.revokePreviousSession).not.toHaveBeenCalled();
    expect(session.authenticated).not.toHaveBeenCalled();
    expect(auth.registerPasskey).not.toHaveBeenCalled();
  });
  it.each([true, false])('keeps confirmation and passkey registration silent when added is %s', async added => {
    const { auth } = setup();
    const origin = 'https://realti-beta.jondevs.com';
    const session = new SessionController({
      initialize: async () => {}, hasSession: async () => true, clear: async () => {}, verifyLink: async () => {},
      handoff: async () => ({ uri: `${origin}/api/native/handoff`, headers: { 'X-Realti-Handoff': 'once' } }),
    }, origin);
    await session.start();
    auth.registerPasskey.mockImplementationOnce(async () => {
      // The replacement web session may commit before the native passkey prompt finishes.
      session.pageCommitted(session.snapshot().source!);
      expect(playHaptic).not.toHaveBeenCalled();
      return added;
    });
    expect(await confirmRegistration(auth, session, identity, '123456')).toBe(added);
    session.pageCommitted(session.snapshot().source!);
    expect(playHaptic).not.toHaveBeenCalled();
    // A later real sign-in still gets its one success haptic.
    await session.authenticated();
    session.pageCommitted(session.snapshot().source!);
    expect(jest.mocked(playHaptic).mock.calls).toEqual([['success']]);
  });
  it('coalesces reconnect with the confirmation handoff instead of clearing the new credentials', async () => {
    const { auth } = setup();
    const source = { uri: 'https://realti-beta.jondevs.com/account', headers: {} };
    const gateway = { initialize: jest.fn(async () => {}), hasSession: jest.fn(async () => true), handoff: jest.fn(async () => source), clear: jest.fn(async () => {}), verifyLink: jest.fn(async () => {}) };
    const session = new SessionController(gateway, 'https://realti-beta.jondevs.com');
    await session.start();
    const finishes: ((value: HandoffSource) => void)[] = [];
    gateway.handoff.mockImplementation(() => new Promise(resolve => { finishes.push(resolve); }));
    const confirming = confirmRegistration(auth, session, identity, '123456').then(added => ({ added }), error => ({ error }));
    await new Promise(resolve => setTimeout(resolve, 0));
    const reconnect = session.retry();
    await new Promise(resolve => setTimeout(resolve, 0));
    finishes[0](source);
    await new Promise(resolve => setTimeout(resolve, 0));
    finishes[1]?.(source);
    const [result] = await Promise.all([confirming, reconnect]);
    expect(result).toEqual({ added: true });
    expect(session.snapshot().status).toBe('signed-in');
    expect(gateway.clear).not.toHaveBeenCalled();
    expect(auth.registerPasskey).toHaveBeenCalledTimes(1);
    expect(gateway.handoff).toHaveBeenCalledTimes(2);
  });
});
