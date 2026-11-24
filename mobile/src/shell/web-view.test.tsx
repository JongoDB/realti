import { act, render, screen } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import { openBrowserAsync } from 'expo-web-browser';
import { ShellWebView } from './web-view';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn().mockResolvedValue({ type: 'cancel' }) }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return { WebView: React.forwardRef(function MockWebView(props: object, ref: unknown) { return <View {...props} ref={ref} />; }) };
});
const origin = 'https://realti-beta.jondevs.com';

describe('docs/specs/native-apps.md', () => {
  beforeEach(() => { jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() }); });
  afterEach(() => { jest.restoreAllMocks(); });
  it('uses the required WebView settings and applies the policy to main-frame loads and new windows', async () => {
    const login = jest.fn();
    const incoming = jest.fn();
    const source = { uri: `${origin}/api/native/handoff?to=%2F`, headers: { 'X-Realti-Handoff': 'one' } };
    await render(<ShellWebView source={source} origin={origin} version="0.2.0" build="4" login={login} incoming={incoming} unauthorized={jest.fn()} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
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
    expect(screen.getByTestId('realti-web-view').props.source).toEqual({ uri: `${origin}/account` });
    expect(openBrowserAsync).toHaveBeenCalledTimes(1);
  });

  it('uses the system app for mail links and rechecks the session on a 401', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const unauthorized = jest.fn();
    await render(<ShellWebView source={{ uri: `${origin}/` }} origin={origin} version="0.2.0" build="4" login={jest.fn()} incoming={jest.fn()} unauthorized={unauthorized} recordPage={jest.fn()} />);
    const view = screen.getByTestId('realti-web-view');
    expect(view.props.onShouldStartLoadWithRequest({ url: 'mailto:a@example.test', isTopFrame: true })).toBe(false);
    expect(open).toHaveBeenCalledWith('mailto:a@example.test');
    view.props.onHttpError({ nativeEvent: { statusCode: 401 } });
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
    const url = `${origin}/login?callbackUrl=%2Fs%2Fabc`;
    view.props.onNavigationStateChange({ url });
    expect(login).toHaveBeenCalledWith('/s/abc');
    view.props.onShouldStartLoadWithRequest({ url, isTopFrame: true });
    view.props.onNavigationStateChange({ url });
    expect(login).toHaveBeenCalledTimes(1);
  });
});
