import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import Shell from '../app/index';
import { SessionExpired } from '../auth/session';

const mockSession = { start: jest.fn(), retry: jest.fn(), signInAgain: jest.fn(), unauthorized: jest.fn() };
const mockAuth = { registerPasskey: jest.fn() };
let mockAddPasskey: () => void;
let mockState: object;
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ setParams: jest.fn() }), Redirect: () => null }));
jest.mock('../auth/provider', () => ({ useNativeAuth: () => ({ auth: mockAuth, session: mockSession, state: mockState }) }));
jest.mock('../shell/web-view', () => ({ ShellWebView: ({ addPasskey }: { addPasskey(): void }) => { mockAddPasskey = addPasskey; return null; } }));
jest.mock('../config/build', () => ({ buildConfig: { serverOrigin: 'https://realti-beta.jondevs.com', version: '0.2.0', build: '4' } }));

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.clearAllMocks(); });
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
