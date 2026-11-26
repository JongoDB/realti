import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Linking, Share, StyleSheet } from 'react-native';
import { openBrowserAsync } from 'expo-web-browser';
import { ShellWebView, type NativePageOptions } from './web-view';
import { assignScript, navigateScript, pageScript } from './bridge';
import { playHaptic } from './haptics';
import { HomesList } from '../screens/homes-list';
import { homesFixture } from '../screens/homes-list.fixture';
import { HybridHistory } from './routes';
import { SessionController, type AuthGateway } from '../auth/session';

const mockInjectJavaScript = jest.fn();
const mockReload = jest.fn();
const mockWebViewMount = jest.fn();
jest.mock('expo-symbols', () => ({ SymbolView: jest.requireActual('react-native').View }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('./haptics', () => ({ playHaptic: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn().mockResolvedValue({ type: 'cancel' }) }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return { WebView: React.forwardRef(function MockWebView(props: object, ref: unknown) {
    React.useEffect(() => { mockWebViewMount(); }, []);
    React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInjectJavaScript, reload: mockReload }));
    return <View {...props} />;
  }) };
});
const origin = 'https://realti-beta.jondevs.com';

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { mockInjectJavaScript.mockClear(); mockReload.mockClear(); mockWebViewMount.mockClear(); jest.mocked(playHaptic).mockClear(); jest.spyOn(AppState, 'addEventListener').mockClear().mockReturnValue({ remove: jest.fn() }); });
  afterEach(() => { jest.restoreAllMocks(); });
  const props = { source: { uri: `${origin}/account` }, origin, version: '0.2.0', build: '4', login: jest.fn(), incoming: jest.fn(), unauthorized: jest.fn(), recordPage: jest.fn(), retryHandoff: jest.fn(), committed: jest.fn() };
  const root = '/s/12345678-1234-1234-1234-123456789abc';
  const chrome = JSON.stringify({ version: 1, type: 'chrome', nav: [{ key: 'homes', label: 'Homes', href: root, current: true }] });
  const nativeRenderer = () => {
    const headers = { 'X-Realti-App': '0.2.0/4' };
    const getCookie = async () => 'better-auth.session_token=fixture';
    return function NativeHomes(options: NativePageOptions) { return <HomesList {...options} key={new URL(options.path, origin).pathname} origin={origin} headers={headers} getCookie={getCookie} unauthorized={props.unauthorized} />; };
  };
  async function openPendingDetail(stampRetainedPage = false, retainedURL = props.source.uri) {
    const data = homesFixture();
    const nativePath = `/s/${data.searchId}?view=turn`;
    const detail = `/s/${data.searchId}/homes/${data.homes[0].id}`;
    const recordPage = jest.fn();
    const source = retainedURL === props.source.uri ? props.source : { uri: retainedURL };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    const rendered = await render(<ShellWebView {...props} source={source} recordPage={recordPage} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    if (stampRetainedPage) await historyHint(view, new URL(source.uri).pathname + new URL(source.uri).search, 'replace', 0);
    await act(async () => view.props.onMessage({ nativeEvent: { url: source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${nativePath}`, isTopFrame: true }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open home, 123 Pine St' }));
    if (source.uri !== `${origin}${detail}`) await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${detail}`, navigationType: 'other' } }));
    return { rendered, view, nativePath, detail, recordPage };
  }
  const documentId = '11111111-1111-4111-8111-111111111111';
  const historyHint = (view: ReturnType<typeof screen.getByTestId>, href: string, action: 'push' | 'replace' | 'pop', position: number) => act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${href}`, data: JSON.stringify({ version: 1, type: 'history', action, href, documentId, position }) } }));

  async function pageSession() {
    const gateway: AuthGateway = {
      initialize: async () => {}, hasSession: async () => true, clear: async () => {}, verifyLink: async () => {},
      handoff: async to => ({ uri: `${origin}/api/native/handoff?to=${encodeURIComponent(to)}`, headers: { 'X-Realti-Handoff': 'once' } }),
    };
    const session = new SessionController(gateway, origin);
    await session.start();
    const source = session.snapshot().source!;
    const recordPage = jest.fn((path: string) => session.recordPage(path));
    return { session, source, recordPage };
  }

  it("a download's address is never saved as the page to reopen", async () => {
    const { session, source, recordPage } = await pageSession();
    await render(<ShellWebView {...props} source={source} recordPage={recordPage} retryHandoff={() => { void session.retry(); }} />);
    const view = screen.getByTestId('realti-web-view');
    const url = `${origin}/download?file=homes`;
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url } }));
    await act(async () => view.props.onNavigationStateChange({ url, loading: true }));
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: url } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url } }));
    expect(screen.getByText("Downloads aren't in the app yet")).toBeTruthy();
    await session.retry();
    expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe('/');
    expect(recordPage).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe('/');
  });

  it.each([
    ['/download?file=homes', 'download', 'before'],
    ['/download?file=homes', 'shown', 'after'],
    ['/account?download=homes', 'download', 'after'],
    ['/account?download=homes', 'shown', 'before'],
  ])('reopens the shown page after %s with %s load-end and %s download state', async (downloadPath, finish, stateOrder) => {
    const { session, source, recordPage } = await pageSession();
    const shown = '/account?section=devices';
    await render(<ShellWebView {...props} source={source} recordPage={recordPage} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${shown}` } }));
    await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${shown}`, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${shown}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${shown}`, loading: false }));
    await session.unauthorized();
    expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe(shown);
    const url = `${origin}${downloadPath}`;
    await act(async () => view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url } }));
    if (stateOrder === 'before') await act(async () => view.props.onNavigationStateChange({ url, loading: true }));
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: url } }));
    const finishURL = finish === 'download' ? url : `${origin}${shown}`;
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: finishURL } }));
    if (stateOrder === 'after') await act(async () => view.props.onNavigationStateChange({ url, loading: false }));
    await session.unauthorized();
    expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe(shown);
    expect(recordPage.mock.calls).not.toContainEqual([downloadPath]);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await session.retry();
    expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe(shown);
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
  });

  it('keeps shown SPA history paths for handoff without acknowledging the handoff early', async () => {
    const { session, source, recordPage } = await pageSession();
    const committed = jest.fn();
    await render(<ShellWebView {...props} source={source} recordPage={recordPage} committed={committed} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await historyHint(view, '/account', 'replace', 0);
    expect(committed).not.toHaveBeenCalled();
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    expect(committed).toHaveBeenCalledTimes(1);
    for (const [path, action, position] of [
      ['/account?section=devices', 'push', 1],
      ['/account?section=passkeys', 'replace', 1],
      ['/account', 'pop', 0],
    ] as const) {
      await historyHint(view, path, action, position);
      await session.retry();
      expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe(path);
    }
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('returns from a download to a shown SPA query without reverting the saved page', async () => {
    const { session, source, recordPage } = await pageSession();
    await render(<ShellWebView {...props} source={source} recordPage={recordPage} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}/account`, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    await historyHint(view, '/account?section=devices', 'push', 1);
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: `${origin}/download` } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await session.retry();
    expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe('/account?section=devices');
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
  });

  it('keeps the last shown page through failed and API loads rather than saving their addresses', async () => {
    const { session, source, recordPage } = await pageSession();
    await render(<ShellWebView {...props} source={source} recordPage={recordPage} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    expect(recordPage).toHaveBeenLastCalledWith('/account');
    for (const path of ['/unreachable', '/api/photos/123', '/api/native/handoff?to=%2Fdownload']) {
      const url = `${origin}${path}`;
      await act(async () => view.props.onLoadStart({ nativeEvent: { url } }));
      await act(async () => view.props.onNavigationStateChange({ url, loading: true }));
      if (path === '/unreachable') await act(async () => view.props.onError({ nativeEvent: { url } }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url } }));
      if (path.startsWith('/api/')) await historyHint(view, path, 'replace', 0);
      await session.retry();
      expect(new URL(session.snapshot().source!.uri).searchParams.get('to')).toBe('/account');
    }
    expect(recordPage.mock.calls.every(([path]) => path === '/account')).toBe(true);
  });

  it('keeps the native Back bar and swipe policy while same-URL web sheets open and close', async () => {
    const { view, detail } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    for (const position of [1, 2]) {
      await historyHint(view, detail, 'push', position);
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}`, navigationType: 'other' } }));
      await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
      expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
      expect(view.props.allowsBackForwardNavigationGestures).toBe(false);
    }
    for (const position of [1, 0, 1, 2]) {
      await historyHint(view, detail, 'pop', position);
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}`, navigationType: 'backforward' } }));
      await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'backforward' }));
      expect(screen.queryByTestId('native-homes-list')).toBeNull();
      expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
      expect(view.props.allowsBackForwardNavigationGestures).toBe(false);
    }
  });

  it('returns across the native boundary from Back while a same-URL web sheet is open', async () => {
    const { view, detail, nativePath, recordPage } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    await historyHint(view, detail, 'push', 1);
    await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    expect(recordPage).toHaveBeenLastCalledWith(nativePath);
  });

  it('still treats a web query push as a different page beyond the native boundary', async () => {
    const { view, detail } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    const query = `${detail}?tab=photos`;
    await historyHint(view, query, 'push', 1);
    expect(screen.queryByTestId('native-hybrid-back')).toBeNull();
    expect(view.props.allowsBackForwardNavigationGestures).toBe(true);
  });

  it('ignores a retained-page replace while a native-to-web destination is pending', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const { view, detail, nativePath, recordPage } = await openPendingDetail(true);
    await historyHint(view, '/account', 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onNavigationStateChange({ url: props.source.uri, navigationType: 'other' }));
    expect(recordPage).toHaveBeenLastCalledWith(nativePath);
    expect(navigations.mock.contexts.at(-1)?.current()).toEqual({ kind: 'web', path: detail });
    // A completion may arrive before this document's first history hint.
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    expect(navigations.mock.contexts.at(-1)?.previous()).toEqual({ kind: 'native', path: nativePath });
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    expect(view.props.allowsBackForwardNavigationGestures).toBe(false);
    await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
  });

  it('does not cancel a pending destination timeout after a stale replace and retained-page finish', async () => {
    jest.useFakeTimers();
    const { rendered, view } = await openPendingDetail(true);
    try {
      await act(async () => jest.advanceTimersByTime(10_000));
      await historyHint(view, '/account', 'replace', 0);
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
      await act(async () => view.props.onNavigationStateChange({ url: props.source.uri, navigationType: 'other' }));
      await act(async () => jest.advanceTimersByTime(10_000));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });

  it.each(['onError', 'onHttpError'])('recreates a failed detail at its current route and preserves native Back after %s', async event => {
    const { view, detail } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    await act(async () => view.props[event]({ nativeEvent: { url: `${origin}${detail}`, statusCode: 503 } }));
    expect(screen.getByText(event === 'onError' ? "Couldn't reach Realti" : "Realti isn't responding")).toBeTruthy();
    let hidden = false;
    for (let node = view.parent; node; node = node.parent) {
      if (StyleSheet.flatten(node.props.style)?.display === 'none') hidden = true;
    }
    expect(hidden).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    const replacement = screen.getByTestId('realti-web-view');
    expect(replacement.props.source).toEqual({ uri: `${origin}${detail}` });
    expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
    await act(async () => replacement.props.onLoadStart({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => replacement.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => replacement.props.onMessage({ nativeEvent: { url: `${origin}${detail}`, data: chrome } }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
  });

  it('recreates an allowed long failed page without the bridge message size cap', async () => {
    await render(<ShellWebView {...props} />);
    const view = screen.getByTestId('realti-web-view');
    const url = `${origin}/account?q=${'a'.repeat(2050)}`;
    await act(async () => view.props.onLoadStart({ nativeEvent: { url } }));
    await act(async () => view.props.onError({ nativeEvent: { url } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('realti-web-view').props.source).toEqual({ uri: url });
    expect(mockWebViewMount).toHaveBeenCalledTimes(2);
  });

  it.each(['/api/version', '/_next/static/file', '/s/..%2Fapi%2Fversion'])('does not recreate a failed non-page destination %s', async path => {
    await render(<ShellWebView {...props} />);
    const view = screen.getByTestId('realti-web-view');
    const url = `${origin}${path}`;
    await act(async () => view.props.onLoadStart({ nativeEvent: { url } }));
    await act(async () => view.props.onHttpError({ nativeEvent: { url, statusCode: 503 } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText("Realti isn't responding")).toBeTruthy();
    expect(mockWebViewMount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('realti-web-view', { includeHiddenElements: true }).props.source).toBe(props.source);
    expect(mockReload).not.toHaveBeenCalled();
  });

  it('ignores foreign callbacks when recovering the current failed page', async () => {
    const { view, detail } = await openPendingDetail();
    await act(async () => view.props.onHttpError({ nativeEvent: { url: `${origin}${detail}`, statusCode: 503 } }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: 'https://evil.test/account' } }));
    await act(async () => view.props.onNavigationStateChange({ url: 'https://evil.test/account', navigationType: 'other' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('realti-web-view').props.source).toEqual({ uri: `${origin}${detail}` });
  });

  it('retains tabs and bridge readiness through repeated same-position fragment pop hints', async () => {
    const path = `${root}/plan/intake`;
    const source = { uri: `${origin}${path}` };
    await render(<ShellWebView {...props} source={source} />);
    const view = screen.getByTestId('realti-web-view');
    await historyHint(view, path, 'replace', 0);
    await act(async () => view.props.onMessage({ nativeEvent: { url: source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: source.uri } }));
    for (let tap = 0; tap < 2; tap++) {
      const fragment = `${path}#confirmation-one`;
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${fragment}`, navigationType: 'click' } }));
      await historyHint(view, fragment, 'pop', 0);
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${fragment}`, navigationType: 'backforward' } }));
      await act(async () => view.props.onNavigationStateChange({ url: `${origin}${fragment}`, navigationType: 'backforward' }));
      expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    }
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript('/account', 'push'));
  });
  it('retains pathname chrome and bridge readiness during query-only traversal between different positions', async () => {
    const path = `${root}/plan`;
    const source = { uri: `${origin}${path}` };
    await render(<ShellWebView {...props} source={source} />);
    const view = screen.getByTestId('realti-web-view');
    await historyHint(view, path, 'replace', 0);
    await act(async () => view.props.onMessage({ nativeEvent: { url: source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: source.uri } }));
    const query = `${path}?homeId=fixture`;
    await historyHint(view, query, 'push', 1);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${query}`, navigationType: 'other' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${query}`, navigationType: 'other' }));
    await historyHint(view, path, 'pop', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: source.uri, navigationType: 'backforward' } }));
    await act(async () => view.props.onNavigationStateChange({ url: source.uri, navigationType: 'backforward' }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript('/account', 'push'));
  });

  it('drops a known retained-document pop while native Homes is visible', async () => {
    const data = homesFixture();
    const recordPage = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} recordPage={recordPage} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await historyHint(view, '/account', 'replace', 0);
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    const nativePath = `/s/${data.searchId}`;
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${nativePath}`, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    const calls = recordPage.mock.calls.length;
    await historyHint(view, '/account', 'pop', 0);
    expect(screen.getByTestId('native-homes-list')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    expect(recordPage).toHaveBeenCalledTimes(calls);
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
  });

  it('rebinds a retained stamped physical slot to the pending web page across native Homes', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const data = homesFixture();
    const { view, detail, nativePath, recordPage } = await openPendingDetail(true, `${origin}/s/${data.searchId}/homes/${data.homes[0].id}`);
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    const final = `${detail}?tab=photos`;
    await historyHint(view, final, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${final}`, navigationType: 'other' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${final}`, navigationType: 'other' }));
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    const history = navigations.mock.contexts.at(-1);
    expect(history?.direction({ documentId, position: 0 })).toBe('stay');
    expect(history?.current()).toEqual({ kind: 'web', path: final });
    await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    expect(recordPage).toHaveBeenLastCalledWith(nativePath);
    expect(history?.direction({ documentId, position: 0 })).toBe('forward');
  });

  it('admits a known full-document forward request before its pop hint when the current page follows native Homes', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const { view, detail } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${detail}`, data: JSON.stringify({ version: 1, type: 'chrome', nav: null }) } }));
    const next = `/s/${homesFixture().searchId}/plan`;
    const nextDocumentId = '22222222-2222-4222-8222-222222222222';
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}${next}` } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${next}`, isTopFrame: true }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${next}` } }));
    const nextHint = (action: 'replace' | 'pop') => act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${next}`, data: JSON.stringify({ version: 1, type: 'history', action, href: next, documentId: nextDocumentId, position: 0 }) } }));
    await nextHint('replace');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${next}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${next}`, navigationType: 'other' }));
    await historyHint(view, detail, 'pop', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}`, navigationType: 'backforward' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'backforward' }));
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    await act(async () => { expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}${next}`, isTopFrame: true, navigationType: 'backforward' })).toBe(true); });
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${next}`, navigationType: 'backforward' } }));
    await nextHint('pop');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${next}`, navigationType: 'backforward' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${next}`, navigationType: 'backforward' }));
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    expect(navigations.mock.contexts.at(-1)?.current()).toEqual({ kind: 'web', path: next });
    expect(navigations.mock.contexts.at(-1)?.previous()).toEqual({ kind: 'web', path: detail });
  });

  it.each(['plan', 'detail'] as const)('keeps native Back after a %s replace hint before RNC other callbacks', async target => {
    const { view, nativePath, detail, recordPage } = await openPendingDetail();
    const start = target === 'plan' ? `/s/${homesFixture().searchId}/plan?homeId=${homesFixture().homes[0].id}` : detail;
    if (start !== detail) {
      await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${start}`, isTopFrame: true }));
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${start}` } }));
    }
    await historyHint(view, start, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${start}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${start}`, navigationType: 'other' }));
    const final = target === 'plan' ? start.split('?')[0] : `${detail}?tab=photos`;
    await historyHint(view, final, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${final}`, navigationType: 'other' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${final}`, navigationType: 'other' }));
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    expect(recordPage).toHaveBeenLastCalledWith(nativePath);
  });

  it('uses positions for forward traversal after a web query-only push instead of treating every pop as back', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const { view, detail } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    const pushed = `${detail}?tab=photos`;
    await historyHint(view, pushed, 'push', 1);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${pushed}`, navigationType: 'other' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${pushed}`, navigationType: 'other' }));
    expect(navigations.mock.contexts.at(-1)?.previous()).toMatchObject({ kind: 'web', path: detail });
    await historyHint(view, detail, 'pop', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}`, navigationType: 'backforward' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'backforward' }));
    await historyHint(view, pushed, 'pop', 1);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${pushed}`, navigationType: 'backforward' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${pushed}`, navigationType: 'backforward' }));
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    expect(navigations.mock.contexts.at(-1)?.current()).toMatchObject({ kind: 'web', path: pushed });
    expect(navigations.mock.contexts.at(-1)?.previous()).toMatchObject({ kind: 'web', path: detail });
  });
  it('accepts a new push reusing a discarded forward position after back and reload', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const { view, detail } = await openPendingDetail();
    await historyHint(view, detail, 'replace', 0);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    const photos = `${detail}?tab=photos`;
    await historyHint(view, photos, 'push', 1);
    await historyHint(view, detail, 'pop', 0);
    // Reload reuses the current entry's namespace/position; its new script starts at zero.
    await historyHint(view, detail, 'replace', 0);
    const comments = `${detail}?tab=comments`;
    await historyHint(view, comments, 'push', 1);
    const history = navigations.mock.contexts.at(-1);
    expect(history?.current()).toEqual({ kind: 'web', path: comments });
    expect(history?.previous()).toEqual({ kind: 'web', path: detail });
    expect(history?.direction({ documentId, position: 1 })).toBe('stay');
    expect(history?.forward()).toBeNull();
  });

  it('adopts a validated SPA final URL while an explicit web path is pending and then accepts its chrome', async () => {
    const { view, detail, recordPage } = await openPendingDetail();
    const final = `${detail}?tab=photos`;
    await historyHint(view, final, 'push', 1);
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${final}`, navigationType: 'other' } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${final}`, navigationType: 'other' }));
    await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${final}`, data: JSON.stringify({ version: 1, type: 'chrome', nav: [{ key: 'offers', label: 'Offers', href: `${root}/offers`, current: true }] }) } }));
    expect(recordPage).toHaveBeenLastCalledWith(final);
    expect(screen.getByRole('button', { name: 'Offers', selected: true })).toBeTruthy();
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
  });

  it('leaves x=10 taps and vertical movement to the page and claims only horizontal edge movement', async () => {
    const { view, detail } = await openPendingDetail();
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    const surface = screen.getByTestId('native-web-back-swipe');
    expect(surface.children).toContain(view);
    expect(surface.props.onStartShouldSetResponderCapture({ nativeEvent: { pageX: 10, pageY: 400 } })).toBe(false);
    await fireEvent(surface, 'touchStart', { nativeEvent: { pageX: 10, pageY: 400 } });
    expect(surface.props.onMoveShouldSetResponderCapture({ nativeEvent: { pageX: 12, pageY: 450 } })).toBe(false);
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    expect(surface.props.onMoveShouldSetResponderCapture({ nativeEvent: { pageX: 40, pageY: 401 } })).toBe(true);
    await fireEvent(surface, 'responderRelease', { nativeEvent: { pageX: 350, pageY: 401 } });
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
  });

  it.each(['finish', 'error'] as const)('ignores a stale retained-page %s without cancelling the pending detail timeout', async callback => {
    jest.useFakeTimers();
    const { rendered, view } = await openPendingDetail();
    try {
      await act(async () => jest.advanceTimersByTime(10_000));
      await act(async () => view.props[callback === 'finish' ? 'onLoadEnd' : 'onError']({ nativeEvent: { url: props.source.uri } }));
      await act(async () => view.props.onNavigationStateChange({ url: props.source.uri, navigationType: 'other' }));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
      await act(async () => jest.advanceTimersByTime(9_999));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });

  it('keeps the native Back boundary after stale retained-page callbacks and a valid detail finish', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const { view, nativePath, detail } = await openPendingDetail();
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onNavigationStateChange({ url: props.source.uri, navigationType: 'other' }));
    await act(async () => view.props.onError({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    expect(screen.getByTestId('native-web-back-swipe', { includeHiddenElements: true })).toBeTruthy();
    const history = navigations.mock.contexts.at(-1);
    expect(history?.current()).toEqual({ kind: 'web', path: detail });
    expect(history?.previous()).toEqual({ kind: 'native', path: nativePath });
    const injections = mockInjectJavaScript.mock.calls.length;
    await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(injections);
  });

  it.each(['chrome', 'http error'] as const)('ignores stale state before updating the pending detail URL used by %s', async callback => {
    const { view, detail } = await openPendingDetail();
    await act(async () => view.props.onNavigationStateChange({ url: props.source.uri, navigationType: 'other' }));
    if (callback === 'chrome') {
      await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${detail}`, data: JSON.stringify({ version: 1, type: 'chrome', nav: [{ key: 'offers', label: 'Offers', href: `${root}/offers`, current: true }] }) } }));
      expect(screen.getByRole('button', { name: 'Offers', selected: true })).toBeTruthy();
    } else {
      await act(async () => view.props.onHttpError({ nativeEvent: { url: `${origin}${detail}`, statusCode: 503 } }));
      expect(screen.getByText("Realti isn't responding")).toBeTruthy();
    }
  });

  it('admits a genuine main-frame redirect before committing its destination with the native return intact', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    const { view, nativePath } = await openPendingDetail();
    await act(async () => { expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}/account/`, isTopFrame: true, navigationType: 'other' })).toBe(true); });
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account/` } }));
    await act(async () => { expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}/account`, isTopFrame: true, navigationType: 'other' })).toBe(true); });
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}/account`, navigationType: 'other' }));
    expect(screen.getByTestId('native-hybrid-back')).toBeTruthy();
    expect(navigations.mock.contexts.at(-1)?.previous()).toEqual({ kind: 'native', path: nativePath });
  });

  it('keeps pure web navigation and swipe back free of native Back chrome or forward navigation', async () => {
    const navigations = jest.spyOn(HybridHistory.prototype, 'navigate');
    await render(<ShellWebView {...props} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    const offers = `${origin}${root}/offers`;
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: offers } }));
    await act(async () => view.props.onNavigationStateChange({ url: offers, navigationType: 'other' }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: offers } }));
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri, navigationType: 'backforward' } }));
    await act(async () => view.props.onNavigationStateChange({ url: props.source.uri, navigationType: 'backforward' }));
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByTestId('native-web-back-swipe')).toBeNull();
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
    expect(view.props.allowsBackForwardNavigationGestures).toBe(true);
    const history = navigations.mock.contexts.at(-1);
    expect(history?.current()).toEqual({ kind: 'web', path: '/account' });
    expect(history?.previous()).toBeNull();
  });

  it('replaces native Homes with a web tab without adding a Back bar or native swipe target', async () => {
    const data = homesFixture();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/s/${data.searchId}`, isTopFrame: true }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Plan' }));
    const plan = `/s/${data.searchId}/plan`;
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript(plan, 'replace'));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${plan}`, navigationType: 'other' }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${plan}` } }));
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to homes' })).toBeNull();
    expect(screen.queryByTestId('native-web-back-swipe')).toBeNull();
    expect(view.props.allowsBackForwardNavigationGestures).toBe(true);
  });

  it.each(['loadEnd then state', 'native URL end then state', 'state only', 'cold native edge'] as const)('returns to native after %s without a navigation-policy callback', async callback => {
    const data = homesFixture();
    const nativePath = `/s/${data.searchId}?view=turn`;
    const detail = `/s/${data.searchId}/homes/${data.homes[0].id}`;
    const source = callback === 'cold native edge' ? { uri: `${origin}/api/native/handoff?to=${encodeURIComponent(nativePath)}`, headers: { 'X-Realti-Handoff': 'once' } } : props.source;
    const recordPage = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} source={source} recordPage={recordPage} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    if (callback === 'cold native edge') await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    else {
      await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    }
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${nativePath}`, isTopFrame: true }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open home, 123 Pine St' }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}`, navigationType: 'other' }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    const injections = mockInjectJavaScript.mock.calls.length;
    if (callback === 'cold native edge') {
      const edge = screen.getByTestId('native-web-back-swipe', { includeHiddenElements: true });
      await fireEvent(edge, 'responderGrant', { nativeEvent: { pageX: 2, pageY: 400 } });
      await fireEvent(edge, 'responderRelease', { nativeEvent: { pageX: 350, pageY: 510 } });
      expect(screen.queryByTestId('native-homes-list')).toBeNull();
      await fireEvent(edge, 'responderGrant', { nativeEvent: { pageX: 2, pageY: 400 } });
      await fireEvent(edge, 'responderRelease', { nativeEvent: { pageX: 350, pageY: 400 } });
    } else {
      const state = { url: callback === 'native URL end then state' ? `${origin}/s/${data.searchId}` : props.source.uri, navigationType: 'backforward', canGoBack: false };
      if (callback === 'loadEnd then state' || callback === 'native URL end then state') await act(async () => view.props.onLoadEnd({ nativeEvent: state }));
      await act(async () => view.props.onNavigationStateChange(state));
    }
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    expect(recordPage).toHaveBeenLastCalledWith(nativePath);
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(injections);
    expect(mockReload).not.toHaveBeenCalled();
  });

  it('commits a native handoff redirect before one API load and never loads a homes backing document', async () => {
    const data = homesFixture();
    const nativePath = `/s/${data.searchId}?view=turn`;
    const source = { uri: `${origin}/api/native/handoff?to=${encodeURIComponent(nativePath)}`, headers: { 'X-Realti-Handoff': 'once' } };
    const committed = jest.fn();
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    const renderNativePage = jest.fn(nativeRenderer());
    await render(<ShellWebView {...props} source={source} committed={committed} renderNativePage={renderNativePage} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    let allowed: boolean | undefined;
    await act(async () => { allowed = view.props.onShouldStartLoadWithRequest({ url: `${origin}${nativePath}`, isTopFrame: true, navigationType: 'other' }); });
    expect(allowed).toBe(false);
    expect(committed).toHaveBeenCalledWith(source);
    expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(renderNativePage.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ bottomInset: 34, onNav: expect.any(Function) }));
    expect(fetcher.mock.calls[0][0]).toBe(`${origin}/api/v1/searches/${data.searchId}/homes?view=turn`);
    expect(view.props.source).toBe(source);
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
  });

  it('keeps the existing web document untouched while native homes refreshes after ten minutes', async () => {
    jest.useFakeTimers();
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    const renderNativePage = nativeRenderer();
    const rendered = await render(<ShellWebView {...props} renderNativePage={renderNativePage} refreshRequest={0} />);
    try {
      const view = screen.getByTestId('realti-web-view');
      await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
      await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/s/${homesFixture().searchId}`, isTopFrame: true }));
      expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
      expect(view.props.source).toBe(props.source);
      const listeners = jest.mocked(AppState.addEventListener).mock.calls.map(call => call[1]);
      await act(async () => { for (const listener of listeners) listener('background'); });
      await act(async () => jest.advanceTimersByTime(600_000));
      await act(async () => { for (const listener of listeners) listener('active'); });
      expect(fetcher).toHaveBeenCalledTimes(2);
      await rendered.rerender(<ShellWebView {...props} renderNativePage={renderNativePage} refreshRequest={1} />);
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(mockInjectJavaScript).not.toHaveBeenCalled();
      expect(mockReload).not.toHaveBeenCalled();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });

  it('does not commit native handoff from an API arrival, a stale redirect, or a failed handoff', async () => {
    const source = { uri: `${origin}/api/native/handoff?to=${encodeURIComponent(root)}`, headers: { 'X-Realti-Handoff': 'once' } };
    const committed = jest.fn();
    const fetcher = jest.spyOn(globalThis, 'fetch');
    await render(<ShellWebView {...props} source={source} committed={committed} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${root}`, isTopFrame: true }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: source.uri } }));
    expect(committed).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onError({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${root}`, isTopFrame: true }));
    expect(committed).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('defers a terminated hidden web process until a native action opens a fresh web document', async () => {
    const data = homesFixture();
    const nativePath = `/s/${data.searchId}`;
    const source = { uri: `${origin}/api/native/handoff?to=${encodeURIComponent(nativePath)}`, headers: { 'X-Realti-Handoff': 'once' } };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} source={source} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${nativePath}`, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    await act(async () => view.props.onContentProcessDidTerminate());
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Open home, 123 Pine St' }));
    const next = screen.getByTestId('realti-web-view');
    expect(next).not.toBe(view);
    expect(next.props.source).toEqual({ uri: `${origin}${nativePath}/homes/${data.homes[0].id}` });
  });

  it('requests a fresh handoff on retry after a native-only landing without reloading the used handoff', async () => {
    const source = { uri: `${origin}/api/native/handoff?to=${encodeURIComponent(root)}`, headers: { 'X-Realti-Handoff': 'once' } };
    const retryHandoff = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} source={source} retryHandoff={retryHandoff} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${root}`, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: `${origin}/download` } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(retryHandoff).toHaveBeenCalledTimes(1);
    expect(mockReload).not.toHaveBeenCalled();
  });

  it('publishes a realtor Offers badge from the native API through onNav to the accessible tab bar', async () => {
    const data = homesFixture('realtor');
    data.nav = [
      { key: 'homes', label: 'Homes', href: `/s/${data.searchId}`, current: true },
      { key: 'offers', label: 'Offers', href: `/s/${data.searchId}/offers`, current: false, badge: 3 },
    ];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/s/${data.searchId}`, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'Offers, 3 waiting', selected: false })).toBeTruthy();
    expect(screen.getByTestId('native-tab-offers').props.accessibilityState.selected).toBe(false);
  });

  it('refreshes an unchanged native path for repeated incoming navigation and combines passkey refresh requests', async () => {
    const data = homesFixture();
    const url = `${origin}/s/${data.searchId}?view=turn`;
    const renderNativePage = nativeRenderer();
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    const rendered = await render(<ShellWebView {...props} renderNativePage={renderNativePage} refreshRequest={0} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const navigation = { url };
    await rendered.rerender(<ShellWebView {...props} navigation={navigation} renderNativePage={renderNativePage} refreshRequest={0} />);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await rendered.rerender(<ShellWebView {...props} navigation={navigation} renderNativePage={renderNativePage} refreshRequest={1} />);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(new Set(fetcher.mock.calls.map(([url]) => url)).size).toBe(1);
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
    expect(view.props.source).toBe(props.source);
  });

  it('does not navigate or refresh the hidden document, or use its stale chrome for a pending detail', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/s/${homesFixture().searchId}`, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'Open home, 123 Pine St' })).toBeTruthy();
    await act(async () => { expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}/account?background=1`, isTopFrame: true })).toBe(false); });
    await fireEvent.press(screen.getByRole('button', { name: 'Open home, 123 Pine St' }));
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript(`/s/${homesFixture().searchId}/homes/${homesFixture().homes[0].id}`, 'push'));
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
    expect(view.props.source).toBe(props.source);
  });

  it('keeps the web document mounted, inert and out of accessibility while native Homes and its sheet are visible', async () => {
    const data = homesFixture();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    const wrapper = () => view.parent!;
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    expect(wrapper().props.accessibilityElementsHidden).toBe(false);
    expect(wrapper().props.importantForAccessibility).toBe('auto');
    expect(StyleSheet.flatten(wrapper().props.style)).toMatchObject({ flex: 1 });
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/s/${data.searchId}`, isTopFrame: true }));
    await screen.findByRole('button', { name: 'More actions for 123 Pine St' });
    const expectRetainedAndIsolated = () => {
      // Fabric omits display:none subtrees from native mounting. A mounted JS
      // WebView alone doesn't prove its WKWebView or current document survives.
      for (let node = view.parent; node; node = node.parent) {
        expect(StyleSheet.flatten(node.props.style)?.display).not.toBe('none');
      }
      expect(wrapper().props.pointerEvents).toBe('none');
      expect(wrapper().props.accessibilityElementsHidden).toBe(true);
      expect(wrapper().props.importantForAccessibility).toBe('no-hide-descendants');
      expect(StyleSheet.flatten(wrapper().props.style)).toMatchObject({ position: 'absolute', opacity: 0, top: 0, bottom: 0, left: 0, right: 0 });
      expect(view.props.allowsBackForwardNavigationGestures).toBe(false);
      expect(wrapper().props.onMoveShouldSetResponderCapture({ nativeEvent: { pageX: 300, pageY: 400 } })).toBe(false);
      expect(view.props.source).toBe(props.source);
    };
    expectRetainedAndIsolated();
    await fireEvent.press(screen.getByRole('button', { name: 'More actions for 123 Pine St' }));
    expectRetainedAndIsolated();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expectRetainedAndIsolated();
    await fireEvent.press(screen.getByRole('button', { name: 'Open home, 123 Pine St' }));
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript(`/s/${data.searchId}/homes/${data.homes[0].id}`, 'push'));
    expect(wrapper().props.pointerEvents).toBe('auto');
    expect(wrapper().props.accessibilityElementsHidden).toBe(false);
    expect(wrapper().props.importantForAccessibility).toBe('auto');
    expect(StyleSheet.flatten(wrapper().props.style)).toMatchObject({ flex: 1 });
    expect(view.props.source).toBe(props.source);
  });

  it('uses API chrome and keeps native selection separate from the retained web document', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/s/${homesFixture().searchId}`, isTopFrame: true }));
    expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: props.source.uri, navigationType: 'other' } }));
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: JSON.stringify({ version: 1, type: 'chrome', nav: null }) } }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Homes', selected: true }));
    expect(mockInjectJavaScript).not.toHaveBeenCalledWith(pageScript('scrollTop'));
    expect(playHaptic).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Select' }));
    expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
  });

  it.each(['link', 'native Back', 'gesture'])('restores the native query from detail via %s without loading homes documents', async action => {
    const data = homesFixture();
    const nativePath = `/s/${data.searchId}?view=turn`;
    const detail = `/s/${data.searchId}/homes/${data.homes[0].id}`;
    const source = { uri: `${origin}/api/native/handoff?to=${encodeURIComponent(nativePath)}`, headers: { 'X-Realti-Handoff': 'once' } };
    const committed = jest.fn();
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } }));
    await render(<ShellWebView {...props} source={source} committed={committed} renderNativePage={nativeRenderer()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}${nativePath}`, isTopFrame: true }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open home, 123 Pine St' }));
    expect(screen.getByTestId('realti-web-view').props.source).toEqual({ uri: `${origin}${detail}` });
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${detail}` } }));
    await act(async () => view.props.onNavigationStateChange({ url: `${origin}${detail}` }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}${detail}` } }));
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    if (action === 'native Back') {
      expect(screen.getByRole('button', { name: 'Back' })).toBe(screen.getByTestId('native-hybrid-back'));
      await fireEvent.press(screen.getByTestId('native-hybrid-back'));
    }
    else await act(async () => {
      expect(view.props.onShouldStartLoadWithRequest({ url: action === 'link' ? `${origin}/s/${data.searchId}` : `${origin}/account`, isTopFrame: true, navigationType: action === 'gesture' ? 'backforward' : 'click' })).toBe(false);
    });
    expect(await screen.findByRole('button', { name: 'More actions for 123 Pine St' })).toBeTruthy();
    expect(props.recordPage).toHaveBeenLastCalledWith(nativePath);
    expect(screen.getByTestId('realti-web-view', { includeHiddenElements: true }).props.source).toEqual({ uri: `${origin}${detail}` });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([url]) => String(url).startsWith(`${origin}/api/v1/searches/`))).toBe(true);
    expect(committed).toHaveBeenCalledTimes(1);
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
  });

  it.each(['#confirmation-one', '#'])('keeps tabs and bridge readiness when the same fragment %s is tapped twice', async fragment => {
    const url = `${origin}${root}/plan/intake`;
    const rendered = await render(<ShellWebView {...props} source={{ uri: url }} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
    for (let tap = 0; tap < 2; tap++) {
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${url}${fragment}`, navigationType: 'click' } }));
      await act(async () => view.props.onNavigationStateChange({ url: `${url}${fragment}` }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
      expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    }
    await rendered.rerender(<ShellWebView {...props} source={view.props.source} navigation={{ url: `${origin}/invite/next` }} />);
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript.mock.calls).toEqual([[navigateScript('/invite/next', 'push')], [navigateScript('/account', 'push')]]);
  });

  it('does not restart the twenty-second timer when the same fragment is tapped twice while loading', async () => {
    jest.useFakeTimers();
    const rendered = await render(<ShellWebView {...props} />);
    try {
      const view = screen.getByTestId('realti-web-view');
      await act(async () => jest.advanceTimersByTime(10_000));
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account#devices`, navigationType: 'other' } }));
      await act(async () => jest.advanceTimersByTime(5_000));
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account#devices`, navigationType: 'click' } }));
      await act(async () => jest.advanceTimersByTime(4_999));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });

  it('starts a real load and a new twenty-second timer when the fragment is removed', async () => {
    jest.useFakeTimers();
    const url = `${origin}/account#devices`;
    const rendered = await render(<ShellWebView {...props} source={{ uri: url }} />);
    try {
      const view = screen.getByTestId('realti-web-view');
      await act(async () => view.props.onMessage({ nativeEvent: { url, data: chrome } }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account`, navigationType: 'click' } }));
      expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
      await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/invite/next` } }));
      expect(mockInjectJavaScript).not.toHaveBeenCalled();
      await act(async () => jest.advanceTimersByTime(19_999));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });

  it.each([
    ['/another-page', 'other'], ['/another-page#devices', 'click'], ['/account?section=devices#x', 'other'], ['/account#devices', 'reload'], ['/account#devices', 'formsubmit'],
  ])('clears chrome and waits for the new bridge for %s / %s', async (path, navigationType) => {
    await render(<ShellWebView {...props} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}${path}`, navigationType } }));
    expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
    await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}${path}`, data: chrome } }));
    expect(mockInjectJavaScript).toHaveBeenCalledWith(navigateScript('/account', 'push'));
  });

  it('requests a fresh handoff instead of replaying the used token when its first load fails', async () => {
    const retryHandoff = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2Faccount`, headers: { 'X-Realti-Handoff': 'used' } };
    await render(<ShellWebView {...props} source={source} retryHandoff={retryHandoff} />);
    await act(async () => screen.getByTestId('realti-web-view').props.onError({ nativeEvent: { url: source.uri } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(retryHandoff).toHaveBeenCalledTimes(1);
    expect(mockReload).not.toHaveBeenCalled();
  });
  it('reports a committed handoff only once an allowed destination page successfully loads', async () => {
    const committed = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2Faccount`, headers: { 'X-Realti-Handoff': 'once' } };
    await render(<ShellWebView {...props} source={source} committed={committed} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    for (const url of [source.uri, `${origin}/login`, `${origin}/app/sign-in?token=x`, 'https://other.test/']) {
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url } }));
    }
    expect(committed).not.toHaveBeenCalled();
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/account`, isTopFrame: true }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account#passkeys` } }));
    expect(committed).toHaveBeenCalledTimes(1);
  });
  it('does not acknowledge a replacement handoff from a late history event on the retained document', async () => {
    const committed = jest.fn();
    const rendered = await render(<ShellWebView {...props} committed={committed} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    committed.mockClear();
    const source = { uri: `${origin}/api/native/handoff?to=%2Faccount`, headers: { 'X-Realti-Handoff': 'new' } };
    await rendered.rerender(<ShellWebView {...props} source={source} committed={committed} />);
    const replacement = screen.getByTestId('realti-web-view');
    await act(async () => replacement.props.onLoadEnd({ nativeEvent: { url: `${origin}/account#old-history` } }));
    expect(committed).not.toHaveBeenCalled();
    await act(async () => replacement.props.onLoadStart({ nativeEvent: { url: source.uri, navigationType: 'other' } }));
    await act(async () => replacement.props.onLoadStart({ nativeEvent: { url: `${origin}/account`, navigationType: 'other' } }));
    await act(async () => replacement.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('does not report a failed handoff as committed when onLoadEnd follows onError', async () => {
    const committed = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2Faccount`, headers: { 'X-Realti-Handoff': 'used' } };
    await render(<ShellWebView {...props} source={source} committed={committed} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onError({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    expect(committed).not.toHaveBeenCalled();
  });

  it('reloads the current page normally once a handoff has committed', async () => {
    const retryHandoff = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2Faccount`, headers: { 'X-Realti-Handoff': 'used' } };
    await render(<ShellWebView {...props} source={source} retryHandoff={retryHandoff} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri } }));
    await act(async () => view.props.onShouldStartLoadWithRequest({ url: `${origin}/account`, isTopFrame: true }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: `${origin}/account` } }));
    await act(async () => view.props.onError({ nativeEvent: { url: `${origin}/account` } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByTestId('realti-web-view').props.source).toEqual({ uri: `${origin}/account` });
    expect(mockWebViewMount).toHaveBeenCalledTimes(2);
    expect(mockReload).not.toHaveBeenCalled();
    expect(retryHandoff).not.toHaveBeenCalled();
  });

  it('reloads from Back when a first-load download has no saved document chrome', async () => {
    jest.useFakeTimers();
    const rendered = await render(<ShellWebView {...props} />);
    try {
      const view = screen.getByTestId('realti-web-view');
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: props.source.uri, navigationType: 'other' } }));
      await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: `${origin}/download` } }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
      await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
      expect(mockReload).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Downloads aren't in the app yet")).toBeNull();
      await act(async () => jest.advanceTimersByTime(20_000));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });
  it('gets a fresh token from Back when a first-load download interrupted the handoff', async () => {
    const retryHandoff = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2Faccount`, headers: { 'X-Realti-Handoff': 'used' } };
    await render(<ShellWebView {...props} source={source} retryHandoff={retryHandoff} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: `${origin}/download` } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(retryHandoff).toHaveBeenCalledTimes(1);
    expect(mockReload).not.toHaveBeenCalled();
  });

  it('returns from downloads to the existing page with its tabs and bridge intact', async () => {
    await render(<ShellWebView {...props} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: `${origin}/download` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
    expect(screen.getByText("Downloads aren't in the app yet")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript).toHaveBeenCalledWith(navigateScript('/account', 'push'));
    expect(mockReload).not.toHaveBeenCalled();
  });
  it('restores document chrome and queued navigation when a provisional page load becomes a download', async () => {
    await render(<ShellWebView {...props} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/download`, navigationType: 'click' } }));
    await act(async () => view.props.onFileDownload({ nativeEvent: { downloadUrl: `${origin}/download` } }));
    await act(async () => view.props.onLoadEnd({ nativeEvent: { url: props.source.uri } }));
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/invite/next` } }));
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    expect(mockInjectJavaScript).toHaveBeenCalledWith(navigateScript('/invite/next', 'push'));
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript('/account', 'push'));
    expect(mockReload).not.toHaveBeenCalled();
  });
  it('loads accepted incoming and repeated new-window URLs beyond the bounded router contract', async () => {
    const rendered = await render(<ShellWebView {...props} />);
    const url = `${origin}/account?q=${'a'.repeat(210)}`;
    await act(async () => screen.getByTestId('realti-web-view').props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
    await rendered.rerender(<ShellWebView {...props} navigation={{ url }} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: url } }));
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: url } }));
    expect(mockInjectJavaScript.mock.calls).toEqual([[assignScript(url)], [assignScript(url)], [assignScript(url)]]);
    expect(view.props.source).toBe(props.source);
  });

  it('dispatches valid chrome, share, haptic and add-passkey messages and ignores untrusted senders', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    const addPasskey = jest.fn();
    await render(<ShellWebView {...props} addPasskey={addPasskey} />);
    const message = async (data: object, url = props.source.uri) => act(async () => screen.getByTestId('realti-web-view').props.onMessage({ nativeEvent: { url, data: JSON.stringify(data) } }));
    const nav = [{ key: 'homes', label: 'Homes', href: '/s/12345678-1234-1234-1234-123456789abc', current: true }];
    await message({ version: 1, type: 'chrome', nav });
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    await message({ version: 1, type: 'chrome', nav: null }, 'about:srcdoc');
    expect(screen.getByRole('button', { name: 'Homes' })).toBeTruthy();
    await message({ version: 1, type: 'share', title: 'A home', url: `${origin}/home` });
    expect(share).toHaveBeenCalledWith({ title: 'A home', url: `${origin}/home` });
    await message({ version: 1, type: 'share', title: 'Bad', url: 'https://other.test/' });
    expect(share).toHaveBeenCalledTimes(1);
    await message({ version: 1, type: 'haptic', kind: 'medium' });
    expect(playHaptic).toHaveBeenCalledWith('medium');
    await message({ version: 1, type: 'add-passkey' });
    expect(addPasskey).toHaveBeenCalledTimes(1);
    await message({ version: 1, type: 'chrome', nav: null });
    expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
  });

  it.each([
    ['onError', { url: `${origin}/account` }, "Couldn't reach Realti", 'Check your connection and try again.'],
    ['onHttpError', { url: `${origin}/account`, statusCode: 503, isTopFrame: true }, "Realti isn't responding", 'Try again in a moment.'],
    ['onFileDownload', { downloadUrl: `${origin}/download` }, "Downloads aren't in the app yet", 'Open Realti in Safari to download this file.'],
  ])('shows the native error for %s and its action', async (event, nativeEvent, title, body) => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await render(<ShellWebView {...props} />);
    await act(async () => screen.getByTestId('realti-web-view').props[event]({ nativeEvent }));
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
    expect(screen.getByText(body)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: event === 'onFileDownload' ? 'Open in Safari' : 'Try again' }));
    if (event === 'onFileDownload') expect(open).toHaveBeenCalledWith(`${origin}/download`);
    else {
      expect(screen.getByTestId('realti-web-view').props.source).toEqual({ uri: `${origin}/account` });
      expect(mockWebViewMount).toHaveBeenCalledTimes(2);
      expect(mockReload).not.toHaveBeenCalled();
    }
  });

  it('leaves 4xx pages visible and ignores 5xx subresource failures', async () => {
    await render(<ShellWebView {...props} />);
    await act(async () => screen.getByTestId('realti-web-view').props.onHttpError({ nativeEvent: { url: `${origin}/account`, statusCode: 404 } }));
    await act(async () => screen.getByTestId('realti-web-view').props.onHttpError({ nativeEvent: { url: `${origin}/image`, statusCode: 503 } }));
    expect(screen.queryByText("Realti isn't responding")).toBeNull();
  });

  it('times out after 20 seconds, cancels on arrival, and bounds process-termination recovery to one reload per minute', async () => {
    jest.useFakeTimers();
    try {
      await render(<ShellWebView {...props} />);
      const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
      await act(async () => jest.advanceTimersByTime(19_999));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
      await act(async () => view.props.onContentProcessDidTerminate());
      expect(mockWebViewMount).toHaveBeenCalledTimes(2);
      expect(mockReload).not.toHaveBeenCalled();
      await act(async () => screen.getByTestId('realti-web-view').props.onContentProcessDidTerminate());
      expect(mockWebViewMount).toHaveBeenCalledTimes(2);
      expect(mockReload).not.toHaveBeenCalled();
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
      await act(async () => jest.advanceTimersByTime(60_000));
      await act(async () => view.props.onContentProcessDidTerminate());
      expect(mockWebViewMount).toHaveBeenCalledTimes(3);
      expect(mockReload).not.toHaveBeenCalled();
      await act(async () => screen.getByTestId('realti-web-view').props.onLoadEnd({ nativeEvent: { url: view.props.source.uri } }));
      await act(async () => jest.advanceTimersByTime(20_000));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
    } finally { jest.useRealTimers(); }
  });

  it('refreshes only for requests made after this shell instance mounted', async () => {
    const rendered = await render(<ShellWebView key="first" {...props} refreshRequest={2} />);
    let view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
    await rendered.rerender(<ShellWebView key="first" {...props} refreshRequest={3} />);
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(1);
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(pageScript('refresh'));
    await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/another-page` } }));
    await rendered.rerender(<ShellWebView key="first" {...props} refreshRequest={4} />);
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(1);
    view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: `${origin}/another-page`, data: chrome } }));
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(2);
    await rendered.rerender(<ShellWebView key="second" {...props} refreshRequest={4} />);
    view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: props.source.uri, data: chrome } }));
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(2);
    await rendered.rerender(<ShellWebView key="second" {...props} refreshRequest={5} />);
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(3);
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(pageScript('refresh'));
  });

  it('refreshes after at least ten minutes in the background and resets after each activation', async () => {
    jest.useFakeTimers();
    try {
      await render(<ShellWebView {...props} />);
      const listener = jest.mocked(AppState.addEventListener).mock.calls.at(-1)![1];
      listener('background');
      await act(async () => jest.advanceTimersByTime(599_999));
      listener('active');
      expect(mockInjectJavaScript).not.toHaveBeenCalled();
      listener('background');
      await act(async () => jest.advanceTimersByTime(600_000));
      listener('active');
      expect(mockInjectJavaScript).toHaveBeenCalledWith(pageScript('refresh'));
      listener('active');
      expect(mockInjectJavaScript).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });
  it('uses the required WebView settings and applies the policy to main-frame loads and new windows', async () => {
    const login = jest.fn();
    const incoming = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': 'one' } };
    await render(<ShellWebView retryHandoff={jest.fn()} committed={jest.fn()} source={source} origin={origin} version="0.2.0" build="4" login={login} incoming={incoming} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
    expect(view.props).toMatchObject({
      source, originWhitelist: ['*'], contentInsetAdjustmentBehavior: 'never',
      allowsBackForwardNavigationGestures: true, pullToRefreshEnabled: true,
      allowsLinkPreview: false, javaScriptCanOpenWindowsAutomatically: false,
      applicationNameForUserAgent: 'RealtiApp/0.2.0 (4)',
    });
    expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}/account`, isTopFrame: true })).toBe(true);
    expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}/login?callbackUrl=%2Finvite%2Fa`, isTopFrame: true })).toBe(false);
    expect(login).toHaveBeenCalledWith('/invite/a');
    expect(view.props.onShouldStartLoadWithRequest({ url: `${origin}/app/sign-in?token=x`, isTopFrame: true })).toBe(false);
    expect(incoming).toHaveBeenCalledWith(`${origin}/app/sign-in?token=x`);
    expect(view.props.onShouldStartLoadWithRequest({ url: 'https://example.test/home', isTopFrame: true })).toBe(false);
    expect(openBrowserAsync).toHaveBeenCalledWith('https://example.test/home');
    expect(view.props.onShouldStartLoadWithRequest({ url: 'https://iframe.test/', isTopFrame: false })).toBe(false);
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: `${origin}/account` } }));
    expect(mockInjectJavaScript).toHaveBeenCalledWith(navigateScript('/account', 'push'));
    expect(screen.getByTestId('realti-web-view').props.source).toBe(source);
    expect(openBrowserAsync).toHaveBeenCalledTimes(1);
  });

  it('injects navigation every time the same new-window URL is opened, without changing the handoff source', async () => {
    const source = { uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': 'once' } };
    await render(<ShellWebView retryHandoff={jest.fn()} committed={jest.fn()} source={source} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const url = `${origin}/account?note="quoted"&name=O'Brien`;
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: url } }));
    view.props.onNavigationStateChange({ url: `${origin}/` });
    await act(async () => view.props.onOpenWindow({ nativeEvent: { targetUrl: url } }));
    expect(mockInjectJavaScript.mock.calls).toEqual([
      [navigateScript(new URL(url).pathname + new URL(url).search, 'push')],
      [navigateScript(new URL(url).pathname + new URL(url).search, 'push')],
    ]);
    expect(screen.getByTestId('realti-web-view').props.source).toBe(source);
  });

  it('drives the ref for repeated warm incoming URLs while retaining the same source', async () => {
    const source = { uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': 'once' } };
    const props = { source, origin, version: '0.2.0', build: '4', login: jest.fn(), incoming: jest.fn(), unauthorized: jest.fn(), recordPage: jest.fn(), retryHandoff: jest.fn(), committed: jest.fn() };
    const rendered = await render(<ShellWebView {...props} />);
    await act(async () => screen.getByTestId('realti-web-view').props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
    const url = `${origin}/invite/again`;
    await rendered.rerender(<ShellWebView {...props} navigation={{ url }} />);
    screen.getByTestId('realti-web-view').props.onNavigationStateChange({ url: `${origin}/account` });
    await rendered.rerender(<ShellWebView {...props} navigation={{ url }} />);
    expect(mockInjectJavaScript).toHaveBeenCalledTimes(2);
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(navigateScript(new URL(url).pathname + new URL(url).search, 'push'));
    expect(screen.getByTestId('realti-web-view').props.source).toBe(source);
  });

  it('uses the system app for mail links and rechecks the session on a 401', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const unauthorized = jest.fn();
    await render(<ShellWebView retryHandoff={jest.fn()} committed={jest.fn()} source={{ uri: `${origin}/` }} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={unauthorized} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
    expect(view.props.onShouldStartLoadWithRequest({ url: 'mailto:a@example.test', isTopFrame: true })).toBe(false);
    expect(open).toHaveBeenCalledWith('mailto:a@example.test');
    view.props.onHttpError({ nativeEvent: { url: `${origin}/`, statusCode: 401 } });
    expect(unauthorized).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it('removes its app-state listener when unmounted', async () => {
    const remove = jest.fn();
    const listen = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
    const view = await render(<ShellWebView retryHandoff={jest.fn()} committed={jest.fn()} source={{ uri: `${origin}/` }} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    await view.unmount();
    expect(remove).toHaveBeenCalled();
    listen.mockRestore();
  });

  it('intercepts client-side login history changes and handles duplicate navigation events once', async () => {
    const login = jest.fn();
    await render(<ShellWebView retryHandoff={jest.fn()} committed={jest.fn()} source={{ uri: `${origin}/account` }} origin={origin} version="0.2.0" build="4" login={login} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: screen.getByTestId('realti-web-view').props.source.uri, data: '{"version":1,"type":"chrome","nav":null}' } }));
    const url = `${origin}/login?callbackUrl=%2Fs%2Fabc`;
    view.props.onNavigationStateChange({ url });
    expect(login).toHaveBeenCalledWith('/s/abc');
    view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true });
    view.props.onNavigationStateChange({ url });
    expect(login).toHaveBeenCalledTimes(1);
  });
});

describe('docs/specs/native-apps.md · real loads of an unchanged URL', () => {
  it('starts the twenty-second timer for the same URL without a fragment', async () => {
    jest.useFakeTimers();
    const origin = 'https://realti-beta.jondevs.com';
    const source = { uri: `${origin}/account` };
    const rendered = await render(<ShellWebView source={source} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} retryHandoff={jest.fn()} committed={jest.fn()} />);
    try {
      const view = screen.getByTestId('realti-web-view');
      await act(async () => view.props.onMessage({ nativeEvent: { url: source.uri, data: JSON.stringify({ version: 1, type: 'chrome', nav: [{ key: 'homes', label: 'Homes', href: '/s/12345678-1234-1234-1234-123456789abc', current: true }] }) } }));
      await act(async () => view.props.onLoadEnd({ nativeEvent: { url: source.uri } }));
      expect(screen.getByRole('button', { name: 'Homes' })).toBeTruthy();
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: source.uri, navigationType: 'other' } }));
      expect(screen.queryByRole('button', { name: 'Homes' })).toBeNull();
      await act(async () => jest.advanceTimersByTime(20_000));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
    } finally { await rendered.unmount(); jest.useRealTimers(); }
  });
});
