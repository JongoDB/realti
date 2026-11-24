import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Linking, Share } from 'react-native';
import { openBrowserAsync } from 'expo-web-browser';
import { ShellWebView } from './web-view';
import { assignScript, navigateScript, pageScript } from './bridge';
import { playHaptic } from './haptics';

const mockInjectJavaScript = jest.fn();
const mockReload = jest.fn();
jest.mock('expo-symbols', () => ({ SymbolView: jest.requireActual('react-native').View }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('./haptics', () => ({ playHaptic: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn().mockResolvedValue({ type: 'cancel' }) }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return { WebView: React.forwardRef(function MockWebView(props: object, ref: unknown) {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInjectJavaScript, reload: mockReload }));
    return <View {...props} />;
  }) };
});
const origin = 'https://realti-beta.jondevs.com';

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { mockInjectJavaScript.mockClear(); mockReload.mockClear(); jest.mocked(playHaptic).mockClear(); jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() }); });
  afterEach(() => { jest.restoreAllMocks(); });
  const props = { source: { uri: `${origin}/account` }, origin, version: '0.2.0', build: '4', login: jest.fn(), incoming: jest.fn(), unauthorized: jest.fn(), recordPage: jest.fn() };
  it('loads accepted incoming and repeated new-window URLs beyond the bounded router contract', async () => {
    const rendered = await render(<ShellWebView {...props} />);
    const url = `${origin}/s/12345678-1234-1234-1234-123456789abc?q=${'a'.repeat(160)}`;
    await act(async () => screen.getByTestId('realti-web-view').props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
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
    const message = async (data: object, url = origin) => act(async () => screen.getByTestId('realti-web-view').props.onMessage({ nativeEvent: { url, data: JSON.stringify(data) } }));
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
    else expect(mockReload).toHaveBeenCalledTimes(1);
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
    await act(async () => view.props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
      await act(async () => view.props.onLoadStart({ nativeEvent: { url: `${origin}/account` } }));
      await act(async () => jest.advanceTimersByTime(19_999));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
      await act(async () => view.props.onContentProcessDidTerminate());
      expect(mockReload).toHaveBeenCalledTimes(1);
      await act(async () => view.props.onContentProcessDidTerminate());
      expect(mockReload).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Couldn't reach Realti")).toBeTruthy();
      await act(async () => jest.advanceTimersByTime(60_000));
      await act(async () => view.props.onContentProcessDidTerminate());
      expect(mockReload).toHaveBeenCalledTimes(2);
      await act(async () => view.props.onLoadEnd());
      await act(async () => jest.advanceTimersByTime(20_000));
      expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
    } finally { jest.useRealTimers(); }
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
    await render(<ShellWebView source={source} origin={origin} version="0.2.0" build="4" login={login} incoming={incoming} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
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
    await render(<ShellWebView source={source} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const url = `${origin}/account?note="quoted"&name=O'Brien`;
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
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
    const props = { source, origin, version: '0.2.0', build: '4', login: jest.fn(), incoming: jest.fn(), unauthorized: jest.fn(), recordPage: jest.fn() };
    const rendered = await render(<ShellWebView {...props} />);
    await act(async () => screen.getByTestId('realti-web-view').props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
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
    await render(<ShellWebView source={{ uri: `${origin}/` }} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={unauthorized} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
    expect(view.props.onShouldStartLoadWithRequest({ url: 'mailto:a@example.test', isTopFrame: true })).toBe(false);
    expect(open).toHaveBeenCalledWith('mailto:a@example.test');
    view.props.onHttpError({ nativeEvent: { url: `${origin}/`, statusCode: 401 } });
    expect(unauthorized).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it('removes its app-state listener when unmounted', async () => {
    const remove = jest.fn();
    const listen = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
    const view = await render(<ShellWebView source={{ uri: `${origin}/` }} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    await view.unmount();
    expect(remove).toHaveBeenCalled();
    listen.mockRestore();
  });

  it('intercepts client-side login history changes and handles duplicate navigation events once', async () => {
    const login = jest.fn();
    await render(<ShellWebView source={{ uri: `${origin}/account` }} origin={origin} version="0.2.0" build="4" login={login} incoming={jest.fn()} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    await act(async () => view.props.onMessage({ nativeEvent: { url: origin, data: '{"version":1,"type":"chrome","nav":null}' } }));
    const url = `${origin}/login?callbackUrl=%2Fs%2Fabc`;
    view.props.onNavigationStateChange({ url });
    expect(login).toHaveBeenCalledWith('/s/abc');
    view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true });
    view.props.onNavigationStateChange({ url });
    expect(login).toHaveBeenCalledTimes(1);
  });
});
