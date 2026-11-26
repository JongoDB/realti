import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Linking, Pressable, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openBrowserAsync } from 'expo-web-browser';
import { WebView } from 'react-native-webview';
import { isLocalPagePath, navigationSchema, type HistoryHint, type NavItem } from '../../../lib/native/bridge';
import type { HandoffSource, PageNavigation } from '../auth/session';
import { theme } from '../theme';
import { assignScript, isServerPage, navigateScript, pageScript, readPageMessage } from './bridge';
import { ErrorView, type ShellErrorKind } from './errors';
import { playHaptic } from './haptics';
import { navigationPolicy, type NavigationRequest } from './navigation-policy';
import { TabBar } from './tab-bar';
import { HybridHistory, nativeNavigationScript, nativeRoute, type HistoryPosition, type HybridEntry } from './routes';
import { nativeHomesCopy } from '../../../lib/copy/native';
import { buildConfig } from '../config/build';
import { smokeCspFlushScript, smokeCspScript } from './smoke-csp';
import { smokeCspRecorder } from './smoke-csp-native';

export type NativePageOptions = {
  path: string;
  navigate(href: string, mode: 'replace' | 'push'): void;
  scrollRequest: number;
  bottomInset?: number;
  refreshRequest?: number;
  onSelectionChange(active: boolean): void;
  onNav?(nav: NavItem[]): void;
};
type Props = {
  source: HandoffSource | { uri: string }; origin: string; version: string; build: string;
  navigation?: PageNavigation;
  login(to: string): void; incoming(url: string): void; unauthorized(): void; recordPage(path: string): void;
  addPasskey?(): void;
  refreshRequest?: number;
  renderNativePage?(options: NativePageOptions): ReactNode;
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
function documentPath(value: string) {
  const url = new URL(value);
  return `${url.pathname}${url.search}`;
}
export function ShellWebView({ source, navigation, origin, version, build, login, incoming, unauthorized, recordPage, addPasskey, refreshRequest, retryHandoff, committed, renderNativePage }: Props) {
  const cspScript = buildConfig.serverOrigin === origin ? smokeCspScript(buildConfig) : undefined;
  const beforeContent = [cspScript, renderNativePage ? nativeNavigationScript(origin) : undefined].filter(Boolean).join('\n') || undefined;
  const webView = useRef<WebView<unknown>>(null);
  const insets = useSafeAreaInsets();
  const [nav, setNav] = useState<NavItem[] | null>(null);
  const [error, setError] = useState<ShellErrorKind | null>(null);
  const [pagePath, setPagePath] = useState<string | null>(null);
  const [webSource, setWebSource] = useState<Props['source']>(source);
  const [webGeneration, setWebGeneration] = useState(0);
  const [nativeNav, setNativeNav] = useState<NavItem[] | null>(null);
  const [nativeSelection, setNativeSelection] = useState(false);
  const [scrollRequest, setScrollRequest] = useState(0);
  const [nativeRefreshRequests, setNativeRefreshRequests] = useState(0);
  const [loadedSource, setLoadedSource] = useState(source);
  const [backTarget, setBackTarget] = useState<HybridEntry | null>(null);
  if (loadedSource !== source) {
    setLoadedSource(source); setPagePath(null); setNativeSelection(false); setNativeNav(null); setWebSource(source); setBackTarget(null); setNav(null); setError(null); setNativeRefreshRequests(0);
  }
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
  const history = useRef(new HybridHistory());
  const nativePath = useRef<string | null>(null);
  const webDocumentReady = useRef(false);
  const webProcessLost = useRef(false);
  const pendingWebPath = useRef<string | null>(null);
  const pendingWebMode = useRef<'push' | 'replace'>('push');
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const lastHistoryHint = useRef<HistoryHint | null>(null);
  useEffect(() => {
    if (!cspScript) return;
    return smokeCspRecorder.registerBarrier(checkpoint => {
      if (!webView.current || failedLoad.current || download.current !== null || webProcessLost.current) return false;
      webView.current?.injectJavaScript(smokeCspFlushScript(checkpoint));
      return true;
    });
  }, [cspScript]);
  const updateBackTarget = useCallback(() => {
    const previous = history.current.previousPage();
    setBackTarget(previous && previous.kind !== history.current.current()?.kind ? previous : null);
  }, []);
  const recordHistory = useCallback((entry: HybridEntry, mode: 'replace' | 'push', stamp?: HistoryPosition) => {
    history.current.navigate(entry, mode, stamp);
    updateBackTarget();
  }, [updateBackTarget]);
  const cancelTimer = useCallback(() => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; }, []);
  const fail = useCallback((kind: ShellErrorKind) => {
    cancelTimer(); failedLoad.current = true; setNav(null); setError(kind);
  }, [cancelTimer]);
  const beginLoad = useCallback(() => {
    lastHistoryHint.current = null;
    cancelTimer(); download.current = null; failedLoad.current = false; bridgeReady.current = false; setError(null); setNav(null);
    timer.current = setTimeout(() => fail('unreachable'), 20_000);
  }, [cancelTimer, fail]);
  const retry = useCallback(() => {
    if (!webDocumentReady.current && webSource === source && 'headers' in source && source.headers['X-Realti-Handoff']) {
      cancelTimer(); retryHandoff(); return;
    }
    if (failedLoad.current) {
      const destination = new URL(pendingWebPath.current ?? loadingURL.current, origin);
      if (!isServerPage(destination.href, origin) || !isLocalPagePath(`${destination.pathname}${destination.search}${destination.hash}`) || navigationPolicy({ url: destination.href, isTopFrame: true }, origin).kind !== 'web') return;
      // Fabric discards the display:none error subtree. Recreate at the active
      // destination, rather than replaying the retained source or used handoff.
      setWebSource({ uri: destination.href });
      setWebGeneration(value => value + 1);
      webDocumentReady.current = false;
      documentChrome.current = null;
      beginLoad();
    } else { beginLoad(); webView.current?.reload(); }
  }, [source, webSource, origin, retryHandoff, beginLoad, cancelTimer]);
  const showNative = useCallback((path: string, mode: 'replace' | 'push') => {
    if (nativePath.current === null || new URL(nativePath.current, origin).pathname !== new URL(path, origin).pathname) setNativeNav(null);
    recordHistory({ kind: 'native', path }, mode);
    nativePath.current = path;
    cancelTimer(); setError(null); setPagePath(path); recordPage(path);
  }, [cancelTimer, origin, recordPage, recordHistory]);
  const navigatePage = useCallback((href: string, mode: 'replace' | 'push') => {
    lastHistoryHint.current = null;
    const native = renderNativePage && nativeRoute(href, origin);
    if (native) {
      if (!hasCommittedPage.current) { pendingNavigation.current = { href: native.path, mode }; return; }
      if (nativePath.current === native.path) setNativeRefreshRequests(value => value + 1);
      showNative(native.path, mode); return;
    }
    if (nativePath.current !== null) {
      nativePath.current = null; setPagePath(null); setNativeSelection(false);
      const page = new URL(href, origin);
      const path = `${page.pathname}${page.search}`;
      recordHistory({ kind: 'web', path }, mode);
      pendingWebPath.current = path;
      pendingWebMode.current = mode;
      setNav(null);
      if (!webDocumentReady.current) {
        if (webProcessLost.current) { webProcessLost.current = false; setWebGeneration(value => value + 1); }
        loadingURL.current = page.href; beginLoad(); setWebSource({ uri: page.href }); return;
      }
    }
    if (!navigationSchema.safeParse([href, mode]).success) {
      // Keep the bounded router contract intact. Full same-origin navigation
      // still handles long incoming URLs and non-page destinations such as files.
      const url = new URL(href, origin).href;
      if (isServerPage(url, origin)) {
        const page = new URL(url);
        pendingWebPath.current = `${page.pathname}${page.search}`; pendingWebMode.current = mode;
        recordHistory({ kind: 'web', path: pendingWebPath.current }, mode);
        webView.current?.injectJavaScript(assignScript(url));
      }
      return;
    }
    if (!bridgeReady.current) { pendingNavigation.current = { href, mode }; return; }
    const page = new URL(href, origin);
    pendingWebPath.current = `${page.pathname}${page.search}`; pendingWebMode.current = mode;
    recordHistory({ kind: 'web', path: pendingWebPath.current }, mode);
    webView.current?.injectJavaScript(navigateScript(href, mode));
  }, [origin, renderNativePage, showNative, beginLoad, recordHistory]);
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
    if (pendingRefresh.current && nativePath.current === null) { pendingRefresh.current = false; webView.current?.injectJavaScript(pageScript('refresh')); }
  }, [navigatePage]);
  useEffect(() => {
    loadingURL.current = source.uri;
    nativePath.current = null; history.current = new HybridHistory(); webDocumentReady.current = false; webProcessLost.current = false; pendingWebPath.current = null;
    pendingWebMode.current = 'push'; swipeStart.current = null;
    lastHistoryHint.current = null;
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
    if (!navigation) return;
    const decision = navigationPolicy({ url: navigation.url, isTopFrame: true }, origin);
    if (decision.kind === 'web' || decision.kind === 'native') openPage(navigation.url);
  }, [navigation, origin, openPage]);
  useEffect(() => {
    if (refreshRequest === previousRefreshRequest.current) return;
    previousRefreshRequest.current = refreshRequest;
    if (!refreshRequest) return;
    if (nativePath.current !== null) return;
    if (bridgeReady.current) webView.current?.injectJavaScript(pageScript('refresh'));
    else pendingRefresh.current = true;
  }, [refreshRequest]);
  useEffect(() => {
    let backgroundAt: number | null = null;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') backgroundAt ??= Date.now();
      if (state === 'active' && backgroundAt !== null) {
        if (nativePath.current === null && Date.now() - backgroundAt >= 10 * 60_000) webView.current?.injectJavaScript(pageScript('refresh'));
        backgroundAt = null;
      }
    });
    return () => subscription.remove();
  }, []);

  function back() {
    const entry = history.current.backPage();
    updateBackTarget();
    if (!entry) return;
    if (entry.kind === 'native') showNative(entry.path, 'replace');
    else if (documentChrome.current && new URL(documentChrome.current.url).pathname + new URL(documentChrome.current.url).search === entry.path) {
      nativePath.current = null; setPagePath(null); setNativeSelection(false); setNav(documentChrome.current.nav); recordPage(entry.path);
    } else navigatePage(entry.path, 'replace');
  }

  function restoreWebBack(url: string, navigationType?: string) {
    if (navigationType !== 'backforward' || nativePath.current !== null || !isServerPage(url, origin)) return false;
    if (lastHistoryHint.current && documentPath(new URL(lastHistoryHint.current.href, origin).href) === documentPath(url)) return false;
    if (history.current.current()?.kind === 'web' && history.current.previous()?.kind === 'native') { back(); return true; }
    const page = new URL(url);
    const path = `${page.pathname}${page.search}`;
    if (history.current.current()?.path !== path) {
      history.current.restore({ kind: 'web', path });
      pendingWebPath.current = null; pendingWebMode.current = 'push';
      updateBackTarget();
    }
    loadingURL.current = url;
    return false;
  }

  function matchesPendingDestination(url: string) {
    return isServerPage(url, origin) && (pendingWebPath.current === null || documentPath(url) === pendingWebPath.current);
  }
  function matchesActiveDestination(url: string) {
    return isServerPage(url, origin) && documentPath(url) === (pendingWebPath.current ?? documentPath(loadingURL.current));
  }

  function recordShownWebPage(url: string) {
    const page = new URL(url);
    if (documentChrome.current && new URL(documentChrome.current.url).pathname === page.pathname) {
      documentChrome.current = { ...documentChrome.current, url };
    }
    intercepted.current = null;
    recordPage(`${page.pathname}${page.search}`);
  }

  function acceptHistoryHint(message: HistoryHint, senderURL: string) {
    if (nativePath.current !== null) return;
    if (new URL(message.href, origin).href !== new URL(senderURL).href) return;
    // A retained document can finish a late refresh/Server Action while its
    // requested destination is loading. Only a push can supply a different SPA
    // final URL; a replace must already belong to the admitted destination.
    if (message.action === 'replace' && pendingWebPath.current !== null && documentPath(senderURL) !== pendingWebPath.current) return;
    const direction = history.current.direction(message);
    const entry: HybridEntry = { kind: 'web', path: documentPath(senderURL) };
    if (message.action === 'pop') {
      const samePathname = new URL(senderURL).pathname === new URL(loadingURL.current).pathname;
      if (direction === 'back' && nativePath.current === null && history.current.previous()?.kind === 'native') {
        lastHistoryHint.current = message; back(); return;
      }
      const target = history.current.traverse(message);
      if (!target && nativePath.current !== null) return;
      if (!target) recordHistory(entry, 'replace', message);
      else updateBackTarget();
      if (target?.kind === 'native') { lastHistoryHint.current = message; showNative(target.path, 'replace'); return; }
      nativePath.current = null; setPagePath(null); setNativeSelection(false);
      // NativeShellBridge republishes chrome only when the pathname changes.
      if (!samePathname) setNav(null);
      cancelTimer(); setError(null);
    } else {
      if (nativePath.current !== null) return;
      recordHistory(entry, pendingWebPath.current !== null ? 'replace' : message.action, message);
    }
    lastHistoryHint.current = message;
    pendingWebPath.current = null; pendingWebMode.current = 'push';
    loadingURL.current = senderURL;
    recordShownWebPage(senderURL);
  }

  function navigate(request: NavigationRequest) {
    const decision = navigationPolicy(request, origin);
    if (renderNativePage && request.isTopFrame !== false && isServerPage(request.url, origin) && request.navigationType === 'backforward' && nativePath.current === null) {
      const forward = history.current.forwardPosition(documentPath(request.url));
      if (forward) { history.current.traverse(forward); updateBackTarget(); }
      else if (history.current.previous()?.kind === 'native') { back(); return false; }
    }
    switch (decision.kind) {
      case 'native': {
        if (!renderNativePage) { if (request.newWindow) openPage(request.url); return true; }
        if (!hasCommittedPage.current) {
          if (!failedLoad.current && (!('headers' in source) || handoffStarted.current)) {
            hasCommittedPage.current = true; committed(source);
          } else return false;
        }
        const previous = history.current.previous();
        const current = history.current.current();
        if (previous?.kind === 'native' && current?.kind === 'web' && current.path.startsWith(`${new URL(decision.path, origin).pathname}/homes/`) && new URL(previous.path, origin).pathname === new URL(decision.path, origin).pathname && !new URL(decision.path, origin).search) back();
        else showNative(decision.path, 'push');
        return false;
      }
      case 'web':
        if (request.newWindow) { openPage(request.url); return false; }
        if (nativePath.current !== null) return false;
        if (request.isTopFrame !== false) {
          const path = documentPath(request.url);
          // A real admitted redirect can replace an in-flight destination;
          // a completion/error/state callback alone cannot retarget it.
          if (pendingWebPath.current !== null && pendingWebPath.current !== path && history.current.current()?.kind === 'web' && history.current.current()?.path === pendingWebPath.current) {
            recordHistory({ kind: 'web', path }, 'replace');
          }
          pendingWebPath.current = path;
        }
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
  const NativePage = renderNativePage;
  const nativePage = pagePath && NativePage ? <NativePage path={pagePath} navigate={navigatePage} scrollRequest={scrollRequest}
    refreshRequest={(refreshRequest ?? 0) + nativeRefreshRequests} bottomInset={insets.bottom} onSelectionChange={setNativeSelection} onNav={setNativeNav} /> : null;
  return <View style={{ flex: 1, backgroundColor: theme.colors.ground }}>
    {error && <ErrorView kind={error} action={() => {
      if (error === 'downloads' && download.current) void Linking.openURL(download.current).catch(() => {});
      else retry();
    }} back={error === 'downloads' ? () => {
      download.current = null; setError(null);
      if (documentChrome.current) {
        loadingURL.current = documentChrome.current.url;
        const page = new URL(documentChrome.current.url);
        const path = `${page.pathname}${page.search}`;
        recordPage(path); setPagePath(null); nativePath.current = null;
        activateBridge(documentChrome.current.nav);
      } else retry();
    } : undefined} />}
    {/* Errors intentionally discard the failed native document; retry recreates
        it at the active destination. Only the healthy retained page stays mounted. */}
    <View style={{ flex: 1, display: error ? 'none' : 'flex' }}>
      {backTarget && <Pressable testID="native-hybrid-back" accessibilityRole="button" onPress={back} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 }}><Text style={{ color: theme.colors.brand }}>{nativeHomesCopy.shellBack}</Text></Pressable>}
      <View style={{ flex: 1 }}>
      {/* Fabric unmounts display:none subtrees. Keep WKWebView mounted beneath
          native Homes so returning to web preserves its document and router. */}
      <View testID={backTarget?.kind === 'native' ? 'native-web-back-swipe' : undefined}
        style={nativePage ? { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, opacity: 0 } : { flex: 1 }} pointerEvents={nativePage ? 'none' : 'auto'} accessibilityElementsHidden={Boolean(nativePage)} importantForAccessibility={nativePage ? 'no-hide-descendants' : 'auto'}
        onStartShouldSetResponderCapture={() => false}
        onTouchStart={event => { if (!nativePage && backTarget?.kind === 'native') swipeStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; }}
        onMoveShouldSetResponderCapture={event => {
          const start = swipeStart.current;
          const dx = start ? event.nativeEvent.pageX - start.x : 0;
          const dy = start ? event.nativeEvent.pageY - start.y : 0;
          return !nativePage && backTarget?.kind === 'native' && Boolean(start && start.x <= 24 && dx > 10 && dx > 2 * Math.abs(dy));
        }}
        onResponderGrant={event => { swipeStart.current ??= { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; }}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={() => { swipeStart.current = null; }}
        onResponderRelease={event => {
          const start = swipeStart.current; swipeStart.current = null;
          if (!nativePage && backTarget?.kind === 'native' && start && event.nativeEvent.pageX - start.x >= 80 && Math.abs(event.nativeEvent.pageY - start.y) <= 60) back();
        }}>
      <WebView<unknown> key={webGeneration} ref={webView} testID="realti-web-view" style={{ flex: 1 }} source={webSource}
        injectedJavaScriptBeforeContentLoaded={beforeContent}
        originWhitelist={['*']} contentInsetAdjustmentBehavior="never" cacheEnabled={false}
        allowsBackForwardNavigationGestures={!nativePage && backTarget?.kind !== 'native'} pullToRefreshEnabled allowsLinkPreview={false}
        javaScriptCanOpenWindowsAutomatically={false} applicationNameForUserAgent={`RealtiApp/${version} (${build})`}
        onShouldStartLoadWithRequest={request => navigate(request)}
        onOpenWindow={({ nativeEvent }) => { navigate({ url: nativeEvent.targetUrl, newWindow: true }); }}
        onMessage={({ nativeEvent }) => {
          if (buildConfig.serverOrigin === origin && smokeCspRecorder.capture(nativeEvent)) return;
          const message = readPageMessage(nativeEvent, origin);
          if (!message) return;
          switch (message.type) {
            case 'history': acceptHistoryHint(message, nativeEvent.url); break;
            case 'chrome':
              if (!matchesActiveDestination(nativeEvent.url)) break;
              documentChrome.current = { nav: message.nav, url: nativeEvent.url };
              activateBridge(message.nav);
              break;
            case 'haptic': void playHaptic(message.kind); break;
            case 'share': void Share.share({ url: message.url, title: message.title }).catch(() => {}); break;
            case 'add-passkey': addPasskey?.(); break;
          }
        }}
        onLoadStart={({ nativeEvent }) => {
          if (nativePath.current !== null || !matchesPendingDestination(nativeEvent.url)) return;
          if (nativeEvent.url === source.uri) handoffStarted.current = true;
          const fragment = isSameDocumentNavigation(loadingURL.current, nativeEvent.url);
          loadingURL.current = nativeEvent.url;
          if (fragment && nativeEvent.navigationType !== 'reload' && nativeEvent.navigationType !== 'formsubmit') return;
          beginLoad();
        }}
        onLoadEnd={event => {
          if (nativePath.current !== null) return;
          const url = event?.nativeEvent.url;
          if (!url) return;
          if (restoreWebBack(url, 'navigationType' in event.nativeEvent ? event.nativeEvent.navigationType : undefined)) return;
          if (!matchesActiveDestination(url)) return;
          cancelTimer();
          loadingURL.current = url;
          if (!failedLoad.current && download.current === null) {
            const kind = navigationPolicy({ url, isTopFrame: true }, origin).kind;
            if ((!('headers' in source) || handoffStarted.current) && isServerPage(url, origin) && !/^\/api(?:\/|$)/.test(new URL(url).pathname) && (kind === 'web' || !renderNativePage && kind === 'native')) {
              if (!hasCommittedPage.current) { hasCommittedPage.current = true; committed(source); }
              const page = new URL(url);
              const path = `${page.pathname}${page.search}`;
              webDocumentReady.current = true;
              recordHistory({ kind: 'web', path }, pendingWebPath.current === path ? pendingWebMode.current : 'push');
              recordShownWebPage(url);
              if (pendingNavigation.current) { const pending = pendingNavigation.current; pendingNavigation.current = null; navigatePage(pending.href, pending.mode); }
            }
            setError(null);
          }
        }}
        onError={({ nativeEvent }) => {
          if (nativePath.current === null && matchesActiveDestination(nativeEvent.url)) fail('unreachable');
        }}
        onContentProcessDidTerminate={() => {
          if (nativePath.current !== null) {
            // Recover on the next visible web route, never by replaying a used handoff.
            webProcessLost.current = true; webDocumentReady.current = false; bridgeReady.current = false; documentChrome.current = null;
            return;
          }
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
            if (restoreWebBack(state.url, state.navigationType)) return;
            const decision = navigationPolicy({ url: state.url, isTopFrame: true }, origin);
            if (decision.kind === 'sign-in' || decision.kind === 'incoming') { navigate({ url: state.url, isTopFrame: true }); return; }
            if (nativePath.current !== null) return;
            if (decision.kind === 'native' && renderNativePage) {
              if (hasCommittedPage.current) showNative(decision.path, 'push');
              return;
            }
            if (!matchesPendingDestination(state.url)) return;
            loadingURL.current = state.url;
            if (!/^\/api(?:\/|$)/.test(url.pathname)) {
              const path = `${url.pathname}${url.search}`;
              const mode = pendingWebPath.current === path ? pendingWebMode.current : 'push';
              pendingWebPath.current = null; pendingWebMode.current = 'push';
              recordHistory({ kind: 'web', path }, mode);
              // Load-start state includes provisional download URLs. Only a
              // successful load or a validated history hint saves a shown page.
            }
          } catch { /* A refused non-URL never becomes a page. */ }
        }}
        onHttpError={({ nativeEvent }) => {
          if (nativePath.current !== null || !matchesActiveDestination(nativeEvent.url)) return;
          if (nativeEvent.statusCode === 401) unauthorized();
          if (nativeEvent.statusCode >= 500 && nativeEvent.statusCode <= 599) fail('server');
        }} />
      </View>
      {nativePage ? <View style={{ flex: 1 }}>{nativePage}</View> : null}
      </View>
      <TabBar nav={nativePage ? nativeSelection ? null : nativeNav : nav} bottomInset={insets.bottom} navigate={navigatePage} scrollTop={() => {
        if (nativePage) setScrollRequest(value => value + 1);
        else webView.current?.injectJavaScript(pageScript('scrollTop'));
      }} />
    </View>
  </View>;
}
