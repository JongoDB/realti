import { useCallback, useEffect, useRef } from 'react';
import { AppState, Linking } from 'react-native';
import { openBrowserAsync } from 'expo-web-browser';
import { WebView } from 'react-native-webview';
import type { HandoffSource, PageNavigation } from '../auth/session';
import { navigationPolicy, type NavigationRequest } from './navigation-policy';

type Props = {
  source: HandoffSource | { uri: string }; origin: string; version: string; build: string;
  navigation?: PageNavigation;
  login(to: string): void; incoming(url: string): void; unauthorized(): void; recordPage(path: string): void;
};
export function ShellWebView({ source, navigation, origin, version, build, login, incoming, unauthorized, recordPage }: Props) {
  const webView = useRef<WebView<unknown>>(null);
  const intercepted = useRef<string | null>(null);
  const assign = useCallback((url: string) => {
    webView.current?.injectJavaScript(`location.assign(${JSON.stringify(url)}); true;`);
  }, []);
  useEffect(() => {
    if (navigation && navigationPolicy({ url: navigation.url, isTopFrame: true }, origin).kind === 'web') assign(navigation.url);
  }, [navigation, origin, assign]);
  useEffect(() => {
    let backgroundAt: number | null = null;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') backgroundAt ??= Date.now();
      if (state === 'active' && backgroundAt !== null) {
        if (Date.now() - backgroundAt >= 10 * 60_000) webView.current?.injectJavaScript('window.__realti?.refresh(); true;');
        backgroundAt = null;
      }
    });
    return () => subscription.remove();
  }, []);

  function navigate(request: NavigationRequest) {
    const decision = navigationPolicy(request, origin);
    switch (decision.kind) {
      case 'web':
        if (request.newWindow) assign(request.url);
        return true;
      case 'sign-in':
        if (intercepted.current !== request.url) { intercepted.current = request.url; login(decision.to); }
        return false;
      case 'incoming':
        if (intercepted.current !== request.url) { intercepted.current = request.url; incoming(decision.url); }
        return false;
      case 'browser': void openBrowserAsync(decision.url).catch(() => {}); return false;
      case 'system': void Linking.openURL(decision.url).catch(() => {}); return false;
      case 'refuse': return false;
    }
  }
  return <WebView<unknown> ref={webView} testID="realti-web-view" style={{ flex: 1 }} source={source}
    originWhitelist={['*']} contentInsetAdjustmentBehavior="never" cacheEnabled={false}
    allowsBackForwardNavigationGestures pullToRefreshEnabled allowsLinkPreview={false}
    javaScriptCanOpenWindowsAutomatically={false} applicationNameForUserAgent={`RealtiApp/${version} (${build})`}
    onShouldStartLoadWithRequest={request => navigate(request)}
    onOpenWindow={({ nativeEvent }) => { navigate({ url: nativeEvent.targetUrl, newWindow: true }); }}
    onNavigationStateChange={state => {
      try {
        const url = new URL(state.url);
        if (url.origin !== origin) return;
        const decision = navigationPolicy({ url: state.url, isTopFrame: true }, origin);
        if (decision.kind === 'sign-in' || decision.kind === 'incoming') {
          navigate({ url: state.url, isTopFrame: true });
          return;
        }
        if (!/^\/api(?:\/|$)/.test(url.pathname)) {
          intercepted.current = null;
          recordPage(`${url.pathname}${url.search}`);
        }
      } catch { /* A refused non-URL never becomes a page. */ }
    }}
    onHttpError={({ nativeEvent }) => { if (nativeEvent.statusCode === 401) unauthorized(); }} />;
}
