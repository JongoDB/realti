import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openBrowserAsync } from 'expo-web-browser';
import { WebView } from 'react-native-webview';
import { navigationSchema, type NavItem } from '../../../lib/native/bridge';
import type { HandoffSource, PageNavigation } from '../auth/session';
import { theme } from '../theme';
import { assignScript, isServerPage, navigateScript, pageScript, readPageMessage } from './bridge';
import { ErrorView, type ShellErrorKind } from './errors';
import { playHaptic } from './haptics';
import { navigationPolicy, type NavigationRequest } from './navigation-policy';
import { TabBar } from './tab-bar';

type Props = {
  source: HandoffSource | { uri: string }; origin: string; version: string; build: string;
  navigation?: PageNavigation;
  login(to: string): void; incoming(url: string): void; unauthorized(): void; recordPage(path: string): void;
  addPasskey?(): void;
  refreshRequest?: number;
  retryHandoff(): void;
  committed(source: Props['source']): void;
};
function isSameDocumentNavigation(previous: string, next: string) {
  if (!next.includes('#')) return false;
  try {
    const before = new URL(previous); const after = new URL(next);
    before.hash = ''; after.hash = '';
    return before.href === after.href;
  } catch { return false; }
}
export function ShellWebView({ source, navigation, origin, version, build, login, incoming, unauthorized, recordPage, addPasskey, refreshRequest, retryHandoff, committed }: Props) {
  const webView = useRef<WebView<unknown>>(null);
  const insets = useSafeAreaInsets();
  const [nav, setNav] = useState<NavItem[] | null>(null);
  const [error, setError] = useState<ShellErrorKind | null>(null);
  const download = useRef<string | null>(null);
  const intercepted = useRef<string | null>(null);
  const loadingURL = useRef(source.uri);
  const failedLoad = useRef(false);
  const hasCommittedPage = useRef(false);
  const handoffStarted = useRef(false);
  const lastTermination = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bridgeReady = useRef(false);
  const documentChrome = useRef<{ nav: NavItem[] | null; url: string } | null>(null);
  const pendingRefresh = useRef(false);
  const previousRefreshRequest = useRef(refreshRequest);
  const pendingNavigation = useRef<{ href: string; mode: 'replace' | 'push' } | null>(null);
  const cancelTimer = useCallback(() => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; }, []);
  const fail = useCallback((kind: ShellErrorKind) => {
    cancelTimer(); failedLoad.current = true; setNav(null); setError(kind);
  }, [cancelTimer]);
  const beginLoad = useCallback(() => {
    cancelTimer(); download.current = null; failedLoad.current = false; bridgeReady.current = false; setError(null); setNav(null);
    timer.current = setTimeout(() => fail('unreachable'), 20_000);
  }, [cancelTimer, fail]);
  const retry = useCallback(() => {
    if (!hasCommittedPage.current && 'headers' in source && source.headers['X-Realti-Handoff']) {
      cancelTimer(); retryHandoff(); return;
    }
    beginLoad(); webView.current?.reload();
  }, [source, retryHandoff, beginLoad, cancelTimer]);
  const navigatePage = useCallback((href: string, mode: 'replace' | 'push') => {
    if (!navigationSchema.safeParse([href, mode]).success) {
      // Keep the bounded router contract intact. Full same-origin navigation
      // still handles long incoming URLs and non-page destinations such as files.
      const url = new URL(href, origin).href;
      if (isServerPage(url, origin)) webView.current?.injectJavaScript(assignScript(url));
      return;
    }
    if (!bridgeReady.current) { pendingNavigation.current = { href, mode }; return; }
    webView.current?.injectJavaScript(navigateScript(href, mode));
  }, [origin]);
  const openPage = useCallback((value: string) => {
    const url = new URL(value);
    navigatePage(`${url.pathname}${url.search}${url.hash}`, 'push');
  }, [navigatePage]);
  const activateBridge = useCallback((items: NavItem[] | null) => {
    bridgeReady.current = true;
    setNav(items);
    if (pendingNavigation.current) {
      const pending = pendingNavigation.current; pendingNavigation.current = null;
      navigatePage(pending.href, pending.mode);
    }
    if (pendingRefresh.current) { pendingRefresh.current = false; webView.current?.injectJavaScript(pageScript('refresh')); }
  }, [navigatePage]);
  useEffect(() => {
    loadingURL.current = source.uri;
    download.current = null;
    hasCommittedPage.current = false;
    handoffStarted.current = false;
    documentChrome.current = null;
    bridgeReady.current = false;
    cancelTimer();
    timer.current = setTimeout(() => fail('unreachable'), 20_000);
    return cancelTimer;
  }, [source, fail, cancelTimer]);
  useEffect(() => {
    if (navigation && navigationPolicy({ url: navigation.url, isTopFrame: true }, origin).kind === 'web') openPage(navigation.url);
  }, [navigation, origin, openPage]);
  useEffect(() => {
    if (refreshRequest === previousRefreshRequest.current) return;
    previousRefreshRequest.current = refreshRequest;
    if (!refreshRequest) return;
    if (bridgeReady.current) webView.current?.injectJavaScript(pageScript('refresh'));
    else pendingRefresh.current = true;
  }, [refreshRequest]);
  useEffect(() => {
    let backgroundAt: number | null = null;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') backgroundAt ??= Date.now();
      if (state === 'active' && backgroundAt !== null) {
        if (Date.now() - backgroundAt >= 10 * 60_000) webView.current?.injectJavaScript(pageScript('refresh'));
        backgroundAt = null;
      }
    });
    return () => subscription.remove();
  }, []);

  function navigate(request: NavigationRequest) {
    const decision = navigationPolicy(request, origin);
    switch (decision.kind) {
      case 'web': if (request.newWindow) openPage(request.url); return true;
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
  return <View style={{ flex: 1, backgroundColor: theme.colors.ground }}>
    {error && <ErrorView kind={error} action={() => {
      if (error === 'downloads' && download.current) void Linking.openURL(download.current).catch(() => {});
      else retry();
    }} back={error === 'downloads' ? () => {
      download.current = null; setError(null);
      if (documentChrome.current) {
        loadingURL.current = documentChrome.current.url;
        activateBridge(documentChrome.current.nav);
      } else retry();
    } : undefined} />}
    <View style={{ flex: 1, display: error ? 'none' : 'flex' }}>
      <WebView<unknown> ref={webView} testID="realti-web-view" style={{ flex: 1 }} source={source}
        originWhitelist={['*']} contentInsetAdjustmentBehavior="never" cacheEnabled={false}
        allowsBackForwardNavigationGestures pullToRefreshEnabled allowsLinkPreview={false}
        javaScriptCanOpenWindowsAutomatically={false} applicationNameForUserAgent={`RealtiApp/${version} (${build})`}
        onShouldStartLoadWithRequest={request => navigate(request)}
        onOpenWindow={({ nativeEvent }) => { navigate({ url: nativeEvent.targetUrl, newWindow: true }); }}
        onMessage={({ nativeEvent }) => {
          const message = readPageMessage(nativeEvent, origin);
          if (!message) return;
          switch (message.type) {
            case 'chrome':
              documentChrome.current = { nav: message.nav, url: nativeEvent.url };
              activateBridge(message.nav);
              break;
            case 'haptic': void playHaptic(message.kind); break;
            case 'share': void Share.share({ url: message.url, title: message.title }).catch(() => {}); break;
            case 'add-passkey': addPasskey?.(); break;
          }
        }}
        onLoadStart={({ nativeEvent }) => {
          if (nativeEvent.url === source.uri) handoffStarted.current = true;
          const fragment = isSameDocumentNavigation(loadingURL.current, nativeEvent.url);
          loadingURL.current = nativeEvent.url;
          if (fragment && nativeEvent.navigationType !== 'reload' && nativeEvent.navigationType !== 'formsubmit') return;
          beginLoad();
        }}
        onLoadEnd={event => {
          cancelTimer();
          if (!failedLoad.current && download.current === null) {
            const url = event?.nativeEvent.url ?? loadingURL.current;
            if (!hasCommittedPage.current && (!('headers' in source) || handoffStarted.current) && isServerPage(url, origin) && !/^\/api(?:\/|$)/.test(new URL(url).pathname) && navigationPolicy({ url, isTopFrame: true }, origin).kind === 'web') {
              hasCommittedPage.current = true; committed(source);
            }
            setError(null);
          }
        }}
        onError={() => fail('unreachable')}
        onContentProcessDidTerminate={() => {
          const now = Date.now();
          const repeated = lastTermination.current !== null && now - lastTermination.current < 60_000;
          lastTermination.current = now;
          if (repeated) fail('unreachable'); else retry();
        }}
        onFileDownload={({ nativeEvent }) => {
          if (!isServerPage(nativeEvent.downloadUrl, origin)) return;
          download.current = nativeEvent.downloadUrl; cancelTimer(); setError('downloads');
        }}
        onNavigationStateChange={state => {
          try {
            const url = new URL(state.url);
            if (!isServerPage(state.url, origin)) return;
            loadingURL.current = state.url;
            const decision = navigationPolicy({ url: state.url, isTopFrame: true }, origin);
            if (decision.kind === 'sign-in' || decision.kind === 'incoming') { navigate({ url: state.url, isTopFrame: true }); return; }
            if (!/^\/api(?:\/|$)/.test(url.pathname)) { intercepted.current = null; recordPage(`${url.pathname}${url.search}`); }
          } catch { /* A refused non-URL never becomes a page. */ }
        }}
        onHttpError={({ nativeEvent }) => {
          if (nativeEvent.url !== loadingURL.current) return;
          if (nativeEvent.statusCode === 401) unauthorized();
          if (nativeEvent.statusCode >= 500 && nativeEvent.statusCode <= 599) fail('server');
        }} />
      <TabBar nav={nav} bottomInset={insets.bottom} navigate={navigatePage} scrollTop={() => webView.current?.injectJavaScript(pageScript('scrollTop'))} />
    </View>
  </View>;
}
