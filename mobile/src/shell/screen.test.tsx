import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import Shell from '../app/index';

const mockSession = { start: jest.fn(), retry: jest.fn(), signInAgain: jest.fn() };
let mockState: object;
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ setParams: jest.fn() }), Redirect: () => null }));
jest.mock('../auth/provider', () => ({ useNativeAuth: () => ({ session: mockSession, state: mockState }) }));
jest.mock('../shell/web-view', () => ({ ShellWebView: () => null }));
jest.mock('../config/build', () => ({ buildConfig: { serverOrigin: 'https://realti-beta.jondevs.com', version: '0.2.0', build: '4' } }));

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.clearAllMocks(); });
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
