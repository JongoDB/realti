import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import Shell from '../app/index';
import { SessionController, SessionExpired, type HandoffSource } from '../auth/session';
import type { NativePageOptions } from './web-view';
import type { ReactNode } from 'react';
import { homesFixture, root } from '../screens/homes-list.fixture';

import { playHaptic } from './haptics';

type ShellInstance = { source: HandoffSource; committed(source: HandoffSource): void; renderNativePage?(options: NativePageOptions): ReactNode };
const mockInstances: { current: ShellInstance }[] = [];
const mockSession = { pageCommitted: jest.fn(), start: jest.fn(), retry: jest.fn(), signInAgain: jest.fn(), unauthorized: jest.fn() };
const mockAuth = { registerPasskey: jest.fn(), headers: { 'X-Realti-App': '0.2.0/4' }, getCookie: jest.fn(async () => 'better-auth.session_token=shell-fixture') };
let mockNativePath: string | null = null;
let mockScrollRequest = 0;
let mockNativeRefreshRequest = 0;
const mockNavigate = jest.fn();
const mockSelection = jest.fn();
const mockNav = jest.fn();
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
  return mockNativePath ? props.renderNativePage?.({ path: mockNativePath, navigate: mockNavigate, scrollRequest: mockScrollRequest, refreshRequest: mockNativeRefreshRequest, onSelectionChange: mockSelection, onNav: mockNav, bottomInset: 34 }) ?? null : null;
} }));
jest.mock('../config/build', () => ({ buildConfig: { serverOrigin: 'https://realti-beta.jondevs.com', version: '0.2.0', build: '4' } }));

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.clearAllMocks(); mockInstances.length = 0; mockNativePath = null; mockScrollRequest = 0; mockNativeRefreshRequest = 0; });
  afterEach(() => { jest.restoreAllMocks(); });
  it('renders the real native list with stable auth options, query state and no fragment', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    mockState = { status: 'signed-in', source: { uri: 'https://realti-beta.jondevs.com/account' } };
    mockNativePath = `${root}?q=Boston#ignored`;
    const rendered = await render(<Shell />);
    expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe(`https://realti-beta.jondevs.com/api/v1/searches/${root.split('/')[2]}/homes?q=Boston`);
    expect(new Headers(options?.headers).get('cookie')).toBe('better-auth.session_token=shell-fixture');
    expect(new Headers(options?.headers).get('X-Realti-App')).toBe('0.2.0/4');
    expect(options?.credentials).toBe('omit');
    expect(mockNav).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ key: 'homes', current: true })]));
    const count = fetcher.mock.calls.length;
    await rendered.rerender(<Shell />);
    expect(fetcher).toHaveBeenCalledTimes(count);
    await fireEvent.press(screen.getByRole('button', { name: 'Open home, 123 Pine St' }));
    expect(mockNavigate).toHaveBeenCalledWith(`${root}/homes/${homesFixture().homes[0].id}`, 'push');
  });

  it('keeps selection across query changes and resets it for a different search', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    mockState = { status: 'signed-in', source: { uri: 'https://realti-beta.jondevs.com/account' } };
    mockNativePath = root;
    const rendered = await render(<Shell />);
    await fireEvent.press(await screen.findByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Select' }));
    expect(mockSelection).toHaveBeenLastCalledWith(true);
    mockNativePath = `${root}?view=turn`;
    await rendered.rerender(<Shell />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(mockSelection).toHaveBeenLastCalledWith(true);
    mockNativePath = '/s/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    await rendered.rerender(<Shell />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    expect(mockSelection).toHaveBeenLastCalledWith(false);
  });
  it('forwards shell refresh requests through the real index to the unchanged native path', async () => {
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    mockState = { status: 'signed-in', source: { uri: 'https://realti-beta.jondevs.com/account' } };
    mockNativePath = `${root}?view=turn`;
    const rendered = await render(<Shell />);
    expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
    mockNativeRefreshRequest = 1;
    await rendered.rerender(<Shell />);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(Array(2).fill(`https://realti-beta.jondevs.com/api/v1/searches/${root.split('/')[2]}/homes?view=turn`));
  });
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
