import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import Shell from '../app/index';
import { SessionController, SessionExpired, type HandoffSource } from '../auth/session';

import { playHaptic } from './haptics';

type ShellInstance = { source: HandoffSource; committed(source: HandoffSource): void };
const mockInstances: { current: ShellInstance }[] = [];
const mockSession = { pageCommitted: jest.fn(), start: jest.fn(), retry: jest.fn(), signInAgain: jest.fn(), unauthorized: jest.fn() };
const mockAuth = { registerPasskey: jest.fn() };
let mockAddPasskey: () => void;
let mockState: object;
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ setParams: jest.fn() }), Redirect: () => null }));
jest.mock('../auth/provider', () => ({ useNativeAuth: () => ({ auth: mockAuth, session: mockSession, state: mockState }) }));
jest.mock('./haptics', () => ({ playHaptic: jest.fn() }));
jest.mock('../shell/web-view', () => ({ ShellWebView: (props: ShellInstance & { addPasskey(): void }) => {
  const React = jest.requireActual('react');
  const [instance] = React.useState(() => { const value = { current: props }; mockInstances.push(value); return value; });
  instance.current = props;
  mockAddPasskey = props.addPasskey;
  return null;
} }));
jest.mock('../config/build', () => ({ buildConfig: { serverOrigin: 'https://realti-beta.jondevs.com', version: '0.2.0', build: '4' } }));

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.clearAllMocks(); mockInstances.length = 0; });
  it('isolates a replacement handoff from the old web view and acknowledges its captured source', async () => {
    const origin = 'https://realti-beta.jondevs.com';
    let token = 0;
    const session = new SessionController({
      initialize: async () => {}, hasSession: async () => true, clear: async () => {}, verifyLink: async () => {},
      handoff: async () => ({ uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': String(++token) } }),
    }, origin);
    mockSession.pageCommitted.mockImplementation(session.pageCommitted);
    await session.authenticated();
    mockState = session.snapshot();
    const rendered = await render(<Shell />);
    const old = mockInstances[0];
    await session.authenticated();
    mockState = session.snapshot();
    await rendered.rerender(<Shell />);
    // Native callbacks on the old view use its most recently installed handler.
    old.current.committed(old.current.source);
    expect(playHaptic).not.toHaveBeenCalled();
    expect(mockInstances).toHaveLength(2);
    const current = mockInstances[1].current;
    current.committed(current.source);
    current.committed(current.source);
    expect(playHaptic).toHaveBeenCalledTimes(1);
    expect(playHaptic).toHaveBeenCalledWith('success');
  });
  it('rechecks the session when adding a passkey receives 401', async () => {
    mockState = { status: 'signed-in', source: { uri: 'https://realti-beta.jondevs.com/account' } };
    mockAuth.registerPasskey.mockRejectedValueOnce(new SessionExpired());
    await render(<Shell />);
    await act(async () => mockAddPasskey());
    await waitFor(() => expect(mockSession.unauthorized).toHaveBeenCalledTimes(1));
  });
  it('opens TestFlight for an old app build', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    mockState = { status: 'signed-out', shellError: 'appUpdate', source: null };
    await render(<Shell />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open TestFlight' }));
    expect(open).toHaveBeenCalledWith('itms-beta://');
    open.mockRestore();
  });
  it('returns to sign-in after a handoff loop', async () => {
    mockState = { status: 'signed-out', shellError: 'signIn', source: null };
    await render(<Shell />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in again' }));
    expect(mockSession.signInAgain).toHaveBeenCalledTimes(1);
  });
  it('retries compatibility initialization when the server is too old', async () => {
    mockState = { status: 'signed-out', shellError: 'serverUpdate', source: null };
    await render(<Shell />);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockSession.retry).toHaveBeenCalledTimes(1);
  });
});
