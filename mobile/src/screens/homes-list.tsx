import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, FlatList, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { openBrowserAsync } from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import type { HomesListData } from '../../../lib/api/v1/homes';
import { frameCopy, homeCopy } from '../../../lib/copy';
import { listCopy } from '../../../lib/copy/list';
import { nativeHomesCopy } from '../../../lib/copy/native';
import { selectHomesCopy } from '../../../lib/copy/select-homes';
import { errorMessage } from '../../../lib/errors';
import { searchNavItems } from '../../../lib/native/shell';
import type { NavItem } from '../../../lib/native/bridge';
import { createHomesClient, HomesFailure, type HomesClientOptions } from '../api/homes';
import { ErrorView } from '../shell/errors';
import { theme } from '../theme';
import { HomesControls } from './homes-controls';
import { playHaptic } from '../shell/haptics';
import { ActionButton, actionLabel, focusNative, HomeCard, Sheet, street, ui, visibleActions, type Home, type HomeAction } from './homes-ui';

export type HomesListProps = HomesClientOptions & {
  path: string; navigate(href: string, mode: 'push' | 'replace'): void; unauthorized(): void;
  refreshRequest?: number; scrollRequest?: number; bottomInset?: number;
  onSelectionChange?(active: boolean): void; onNav?(nav: NavItem[]): void; onData?(data: HomesListData): void;
};
function withVote(home: Home, next: Home['myVote']): Home {
  if (home.myVote === next) return home;
  const tally = { ...home.tally };
  const known = (value: Home['myVote']): value is 'yes' | 'maybe' | 'no' => value === 'yes' || value === 'maybe' || value === 'no';
  if (known(home.myVote)) tally[home.myVote] = Math.max(0, tally[home.myVote] - 1);
  else if (home.myVote === null) tally.unvoted = Math.max(0, tally.unvoted - 1);
  if (known(next)) tally[next]++;
  else if (next === null) tally.unvoted++;
  return { ...home, myVote: next, tally };
}
function failureKind(error: HomesFailure) { return error.status >= 500 ? 'server' as const : 'unreachable' as const; }
type ListRow = { key: string; home: Home } | { key: string; title: string };
function rateMessage(error: HomesFailure) { return error.status === 503 ? nativeHomesCopy.limitUnavailable : nativeHomesCopy.limited; }
export function HomesList({ path, origin, headers, getCookie, navigate, unauthorized, refreshRequest, scrollRequest, bottomInset = 0, onSelectionChange, onData, onNav }: HomesListProps) {
  const client = useMemo(() => createHomesClient({ origin, headers, getCookie }), [origin, headers, getCookie]);
  const [data, setData] = useState<HomesListData | null>(null);
  const hasListData = useRef(false);
  useLayoutEffect(() => { hasListData.current = data !== null; }, [data]);
  const [error, setError] = useState<HomesFailure | null>(null);
  const [menu, setMenu] = useState<Home | null>(null);
  const [confirmation, setConfirmation] = useState<Home | 'bulk' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [unknownVotes, setUnknownVotes] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const scroll = useRef<ComponentRef<typeof FlatList<ListRow>>>(null);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const moreNodes = useRef(new Map<string, ComponentRef<typeof View>>());
  const cardNodes = useRef(new Map<string, ComponentRef<typeof View>>());
  const selectButton = useRef<ComponentRef<typeof View>>(null);
  const removeButton = useRef<ComponentRef<typeof View>>(null);
  const pendingIds = useRef(new Set<string>());
  const pendingVotes = useRef(new Map<string, Home['myVote']>());
  const unknownVoteIds = useRef(new Set<string>());
  const attemptedDeletes = useRef(new Set<string>());
  const mutation = useRef(new AbortController());
  const loadAbort = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const callbacks = useRef({ unauthorized, onData, onSelectionChange, onNav });
  useEffect(() => { callbacks.current = { unauthorized, onData, onSelectionChange, onNav }; }, [unauthorized, onData, onSelectionChange, onNav]);
  const [shownPath, setShownPath] = useState(path);
  const [seenRefresh, setSeenRefresh] = useState(refreshRequest);
  const pathname = new URL(path, origin).pathname;
  const firstRefresh = useRef(refreshRequest);
  const firstScroll = useRef(scrollRequest);
  const disabled = retryAt > now;
  function announce(text: string) { setNotice(text); AccessibilityInfo.announceForAccessibility(text); }
  const handleLoadFailure = useCallback((failure: HomesFailure, purpose: 'page' | 'vote') => {
    if (failure.status === 401) { callbacks.current.unauthorized(); return; }
    setRetryAt(failure.retryAt); setNow(Date.now());
    if (purpose === 'vote' && hasListData.current && failure.status !== 403 && failure.status !== 404) {
      setNotice(nativeHomesCopy.voteUncertain); AccessibilityInfo.announceForAccessibility(nativeHomesCopy.voteUncertain);
    } else setError(failure);
  }, []);
  const load = useCallback((purpose: 'page' | 'vote' = 'page') => {
    const current = ++revision.current;
    const unknownAtStart = new Set(unknownVoteIds.current);
    loadAbort.current?.abort();
    const abort = new AbortController(); loadAbort.current = abort;
    return client.load(path, abort.signal).then(loaded => {
      if (abort.signal.aborted || current !== revision.current) return;
      setError(null); setData({ ...loaded, homes: loaded.homes.map(home => pendingVotes.current.has(home.id) ? withVote(home, pendingVotes.current.get(home.id)!) : home) });
      for (const id of unknownAtStart) unknownVoteIds.current.delete(id);
      setUnknownVotes(new Set(unknownVoteIds.current));
      if (!unknownVoteIds.current.size) setNotice(previous => previous === nativeHomesCopy.voteUncertain ? '' : previous);
      setSelected(previous => new Set([...previous].filter(id => loaded.homes.some(home => home.id === id))));
      callbacks.current.onData?.(loaded);
      callbacks.current.onNav?.(loaded.nav ?? searchNavItems(loaded.searchId, `/s/${loaded.searchId}`, {
        offers: ['buyer', 'partner', 'realtor'].includes(loaded.viewer.role), surface: 'phone',
      }));
    }).catch(caught => {
      if (abort.signal.aborted || current !== revision.current) return;
      const failure = caught instanceof HomesFailure ? caught : new HomesFailure(0, 'unexpected');
      handleLoadFailure(failure, purpose);
    });
  }, [client, path, handleLoadFailure]);
  const reload = useCallback(async (clear = false) => {
    if (clear && !unknownVoteIds.current.size) { setError(null); setData(null); }
    await load();
  }, [load]);
  async function refresh() {
    if (refreshing) return;
    const signal = mutation.current.signal;
    setRefreshing(true);
    try { await reload(); }
    finally { if (!signal.aborted) setRefreshing(false); }
  }
  // A route's new request starts with no previously rendered page or open sheet.
  // Preserve selection across query changes; a different search starts a new selection.
  if (shownPath !== path || seenRefresh !== refreshRequest) {
    setShownPath(path); setSeenRefresh(refreshRequest); setData(null); setError(null); setMenu(null); setConfirmation(null); setNotice('');
    setPending(new Set()); setUnknownVotes(new Set()); setRemoving(false); setRefreshing(false);
    if (new URL(shownPath, origin).pathname !== pathname) { setSelectMode(false); setSelected(new Set()); }
  }
  useEffect(() => { attemptedDeletes.current.clear(); }, [pathname]);
  useEffect(() => {
    mutation.current.abort(); mutation.current = new AbortController(); pendingIds.current.clear(); pendingVotes.current.clear(); unknownVoteIds.current.clear();
    void load();
    return () => { loadAbort.current?.abort(); mutation.current.abort(); };
  }, [load]);
  useEffect(() => { callbacks.current.onSelectionChange?.(selectMode); return () => callbacks.current.onSelectionChange?.(false); }, [selectMode]);
  useEffect(() => {
    if (retryAt <= Date.now()) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      const remaining = retryAt - Date.now();
      if (remaining > 0) timer = setTimeout(wake, Math.min(remaining, 2_147_483_647));
      else setNow(Date.now());
    };
    wake();
    return () => clearTimeout(timer);
  }, [retryAt]);
  useEffect(() => {
    if (firstRefresh.current === refreshRequest) return;
    firstRefresh.current = refreshRequest; unknownVoteIds.current.clear(); void load();
  }, [refreshRequest, load]);
  useEffect(() => {
    if (firstScroll.current === scrollRequest) return;
    firstScroll.current = scrollRequest; scroll.current?.scrollToOffset({ offset: 0, animated: false }); focusNative(heading.current);
  }, [scrollRequest]);
  useEffect(() => {
    let background: number | null = null;
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background') background ??= Date.now();
      if (state === 'active' && background !== null) { if (Date.now() - background >= 10 * 60_000) void reload(true); background = null; }
    });
    return () => listener.remove();
  }, [reload]);
  function closeMenu() { const id = menu?.id; setMenu(null); if (id) requestAnimationFrame(() => focusNative(moreNodes.current.get(id) ?? null)); }
  function openMenu(home: Home) { if (menu || selectMode || removing) return; void playHaptic('medium'); setMenu(home); }
  function enterSelection(id?: string) {
    setMenu(null); setSelectMode(true); setSelected(new Set(id ? [id] : []));
    requestAnimationFrame(() => focusNative(cardNodes.current.get(id ?? data?.homes[0]?.id ?? '') ?? null));
  }
  function leaveSelection() { setSelectMode(false); setSelected(new Set()); requestAnimationFrame(() => focusNative(selectButton.current)); }
  async function action(home: Home, item: HomeAction) {
    setMenu(null);
    switch (item.key) {
      case 'open': case 'edit': case 'plan': if (item.href) navigate(item.href, 'push'); break;
      case 'listing':
        if (item.href) { try { const url = new URL(item.href); if (url.protocol === 'https:' || url.protocol === 'http:') await openBrowserAsync(url.href); } catch { /* Refuse an unusable listing. */ } }
        break;
      case 'copy-address':
        try { await Clipboard.setStringAsync(home.formattedAddress); announce(listCopy.card.copied); } catch { announce(listCopy.card.copyFailed); }
        requestAnimationFrame(() => focusNative(moreNodes.current.get(home.id) ?? null)); break;
      case 'select': enterSelection(home.id); break;
      case 'remove': setConfirmation(home); break;
    }
  }
  async function vote(home: Home, value: 'yes' | 'maybe' | 'no') {
    if (!data || pendingIds.current.has(home.id) || unknownVoteIds.current.has(home.id) || disabled) return;
    const previous = home.myVote;
    const next = previous === value ? null : value;
    const signal = mutation.current.signal;
    pendingIds.current.add(home.id); pendingVotes.current.set(home.id, next); setPending(new Set(pendingIds.current));
    void playHaptic('light');
    setData(current => current && ({ ...current, homes: current.homes.map(row => row.id === home.id ? withVote(row, next) : row) }));
    try {
      await client.vote(data.searchId, home.id, next, signal);
      if (signal.aborted) return;
      pendingVotes.current.delete(home.id);
      announce(next ? listCopy.card.voted(next) : listCopy.card.cleared);
      // Re-read derived piles, tallies and household counts after the command succeeds.
      await reload();
      requestAnimationFrame(() => {
        if (!moreNodes.current.has(home.id)) { scroll.current?.scrollToOffset({ offset: 0, animated: false }); focusNative(heading.current); }
      });
    } catch (caught) {
      if (signal.aborted) return;
      pendingVotes.current.delete(home.id);
      const failure = caught instanceof HomesFailure ? caught : new HomesFailure(0, 'unexpected');
      if (failure.uncertain) {
        unknownVoteIds.current.add(home.id); setUnknownVotes(new Set(unknownVoteIds.current));
        announce(nativeHomesCopy.voteUncertain);
        try {
          // The current query can exclude the home after this vote. Read the
          // unfiltered list to learn its saved state, then refresh this page.
          const recovered = await client.load(`/s/${data.searchId}`, signal);
          if (signal.aborted) return;
          const actual = recovered.homes.find(row => row.id === home.id);
          if (actual) setData(current => current && ({ ...current, homes: current.homes.map(row => row.id === home.id ? withVote(row, actual.myVote) : row) }));
          await load('vote');
          if (signal.aborted) return;
          if (unknownVoteIds.current.has(home.id)) return;
          const value = actual?.myVote;
          announce(!actual ? nativeHomesCopy.voteHomeMissing : value === null ? nativeHomesCopy.noSavedVote
            : value === 'yes' || value === 'maybe' || value === 'no' ? nativeHomesCopy.savedVote(homeCopy.vote[value]) : nativeHomesCopy.voteUncertain);
        } catch (caughtRead) {
          if (signal.aborted) return;
          const readFailure = caughtRead instanceof HomesFailure ? caughtRead : new HomesFailure(0, 'unexpected');
          handleLoadFailure(readFailure, 'vote');
        }
        return;
      }
      setData(current => current && ({ ...current, homes: current.homes.map(row => row.id === home.id ? withVote(row, previous) : row) }));
      if (failure.status === 401) callbacks.current.unauthorized();
      setRetryAt(failure.retryAt); setNow(Date.now());
      announce(failure.status === 429 || failure.status === 503 ? rateMessage(failure) : nativeHomesCopy.voteFailed);
    } finally { if (!signal.aborted) { pendingIds.current.delete(home.id); pendingVotes.current.delete(home.id); setPending(new Set(pendingIds.current)); } }
  }
  async function remove() {
    if (!data || !confirmation || removing || disabled) return;
    setRemoving(true); const signal = mutation.current.signal;
    try {
      let result;
      if (confirmation === 'bulk') result = await client.removeHomes(data.searchId, [...selected], signal);
      else {
        const retried = attemptedDeletes.current.has(confirmation.id);
        attemptedDeletes.current.add(confirmation.id);
        try { await client.removeHome(data.searchId, confirmation.id, signal); }
        catch (caught) { if (!(retried && caught instanceof HomesFailure && caught.status === 404 && caught.code === 'not_found')) throw caught; }
        result = { removed: [confirmation.id], kept: [], missing: [] };
      }
      if (signal.aborted) return;
      announce(selectHomesCopy.result({ removed: result.removed.length, kept: result.kept.length, missing: result.missing.length }));
      setData(current => current && ({ ...current, homes: current.homes.filter(home => !result.removed.includes(home.id) && !result.missing.includes(home.id)) }));
      setConfirmation(null); setSelectMode(false); setSelected(new Set());
      await reload(); requestAnimationFrame(() => { scroll.current?.scrollToOffset({ offset: 0, animated: false }); focusNative(heading.current); });
    } catch (caught) {
      if (signal.aborted) return;
      const failure = caught instanceof HomesFailure ? caught : new HomesFailure(0, 'unexpected');
      if (failure.status === 401) callbacks.current.unauthorized();
      setRetryAt(failure.retryAt); setNow(Date.now());
      announce(failure.status === 429 || failure.status === 503 ? rateMessage(failure) : failure.uncertain ? selectHomesCopy.uncertain : failure.code === 'remove_failed' ? selectHomesCopy.failed(confirmation === 'bulk' ? selected.size : 1) : errorMessage(failure.code));
    } finally { if (!signal.aborted) setRemoving(false); }
  }
  if (error) {
    if (error.status === 403 || error.status === 404) return <View style={ui.content}><Text accessibilityRole="header" style={ui.heading}>{frameCopy.notFound.title}</Text><Text style={ui.text}>{frameCopy.notFound.body}</Text><ActionButton label={frameCopy.notFound.toSearches} onPress={() => navigate('/', 'replace')} /></View>;
    if (error.status === 429 || error.status === 503) return <View style={ui.content}><Text accessibilityRole="header" style={ui.heading}>{rateMessage(error)}</Text><ActionButton label={nativeHomesCopy.retry} disabled={disabled} onPress={() => void reload(true)} /></View>;
    return <ErrorView kind={failureKind(error)} action={() => void reload(true)} />;
  }
  if (!data) return <ActivityIndicator accessibilityLabel={nativeHomesCopy.loading} />;
  const selectedHomes = data.homes.filter(home => selected.has(home.id));
  const kept = selectedHomes.filter(home => !home.canRemove).length;
  const removable = selectedHomes.length - kept;
  const managing = data.homes.some(home => home.actions.some(item => item.key === 'select'));
  const rows: ListRow[] = data.groups.length ? data.groups.flatMap(group => [{ key: `group-${group.key}`, title: group.title }, ...group.homeIds.flatMap(id => { const home = data.homes.find(row => row.id === id); return home ? [{ key: `${group.key}-${id}`, home }] : []; })]) : data.homes.map(home => ({ key: home.id, home }));
  return <View style={ui.page} testID="native-homes-list">
    <FlatList<ListRow> testID="native-homes-scroll" ref={scroll} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />} contentContainerStyle={ui.content} accessibilityElementsHidden={menu !== null || confirmation !== null} importantForAccessibility={menu || confirmation ? 'no-hide-descendants' : 'auto'}
      data={rows} keyExtractor={row => row.key} initialNumToRender={4} maxToRenderPerBatch={4} windowSize={5}
      renderItem={({ item }) => 'home' in item ? renderHome(item.home) : <Text accessibilityRole="header" style={ui.heading}>{item.title}</Text>}
      ListHeaderComponent={<View testID="native-homes-header" style={{ gap: 16 }}>
      <Text ref={heading} accessibilityRole="header" style={ui.heading}>{data.searchName}</Text>
      <View style={ui.row}>{data.allSearches === true && <ActionButton label={frameCopy.allSearches} onPress={() => navigate('/', 'push')} />}<ActionButton label={listCopy.rail.people} onPress={() => navigate(`/s/${data.searchId}/members`, 'push')} /><ActionButton label={frameCopy.account} onPress={() => navigate('/account', 'push')} /></View>
      <Text style={ui.muted}>{listCopy.summary(data.counts.all, data.counts.turn)}</Text>
      <TextInput accessibilityLabel={listCopy.search.label} placeholder={listCopy.search.placeholder} defaultValue={data.state.q} style={ui.input} returnKeyType="search" onSubmitEditing={event => { const url = new URL(path, origin); url.searchParams.set('q', event.nativeEvent.text); navigate(`${url.pathname}${url.search}`, 'replace'); }} />
      {notice && !(notice === nativeHomesCopy.voteUncertain && unknownVotes.size) ? <Text accessibilityLiveRegion="polite" style={ui.text}>{notice}</Text> : null}
      <View style={ui.row}>{(Object.keys(listCopy.piles) as (keyof typeof listCopy.piles)[]).map(view => <ActionButton key={view} label={`${listCopy.piles[view]} (${data.counts[view]})`} selected={data.state.view === view} onPress={() => { const url = new URL(path, origin); url.searchParams.set('view', view); navigate(`${url.pathname}${url.search}`, 'replace'); }} />)}</View>
      <HomesControls data={data} change={values => { const url = new URL(path, origin); for (const [key, value] of Object.entries(values)) { if (key === 'maxPrice') url.searchParams.delete('maxPriceCents'); url.searchParams.delete(key); if (value && value !== 'any') url.searchParams.set(key, value); } navigate(`${url.pathname}${url.search}`, 'replace'); }} />
      {!selectMode && managing && <ActionButton label={selectHomesCopy.select} onPress={() => enterSelection()} buttonRef={selectButton} />}
      </View>}
      ListEmptyComponent={      <View><Text accessibilityRole="header" style={ui.heading}>{data.counts.all ? listCopy.empty.filteredTitle : listCopy.empty.title}</Text><Text style={ui.text}>{data.counts.all ? listCopy.empty.filteredBody : listCopy.empty.body}</Text><ActionButton label={data.counts.all ? listCopy.empty.clear : listCopy.empty.add} onPress={() => navigate(data.counts.all ? `/s/${data.searchId}` : `/s/${data.searchId}/homes/new`, data.counts.all ? 'replace' : 'push')} /></View>}
      ListFooterComponent={<View style={ui.cardBody}><Text accessibilityRole="header" style={ui.heading}>{data.viewer.role === 'buyer' ? listCopy.rail.brief : listCopy.rail.briefOther}</Text>
        {data.briefChips.map(chip => <Text key={chip} style={ui.text}>{chip}</Text>)}
        {!data.briefChips.length && <Text style={ui.muted}>{listCopy.rail.noBrief}</Text>}
        {!data.briefSaved && data.briefChips.length > 0 && <Text style={ui.muted}>{data.viewer.role === 'buyer' ? listCopy.rail.starter : listCopy.rail.starterOther(data.buyerName ?? listCopy.rail.theBuyer)}</Text>}
        <ActionButton label={data.viewer.role === 'buyer' ? data.briefSaved ? listCopy.rail.editBrief : listCopy.rail.reviewBrief : listCopy.rail.seeBrief} onPress={() => navigate(`/s/${data.searchId}/criteria`, 'push')} />
        <Text accessibilityRole="header" style={ui.heading}>{listCopy.rail.label}</Text>
        {data.householdRail.members.map(member => <Text key={member.userId} style={ui.text}>{member.name} · {(['buyer', 'partner', 'family', 'realtor'] as const).find(role => role === member.role) ? listCopy.rail.role(member.role as 'buyer' | 'partner' | 'family' | 'realtor') : nativeHomesCopy.member} · {listCopy.rail.toVote(member.toVote)}</Text>)}
        <ActionButton label={listCopy.rail.people} onPress={() => navigate(`/s/${data.searchId}/members`, 'push')} />
      </View>}
    />
    {selectMode && <View style={[ui.content, ui.card, { paddingBottom: 16 + bottomInset }]}><Text accessibilityLiveRegion="polite" style={ui.text}>{selectHomesCopy.selected(selected.size)}</Text><View style={ui.row}><ActionButton label={data.homes.length === selected.size ? selectHomesCopy.clear : selectHomesCopy.selectAll} onPress={() => setSelected(data.homes.length === selected.size ? new Set() : new Set(data.homes.map(home => home.id)))} disabled={removing} /><ActionButton label={selectHomesCopy.remove} destructive disabled={!selected.size || removing || disabled} buttonRef={removeButton} onPress={() => setConfirmation('bulk')} /><ActionButton label={selectHomesCopy.cancel} onPress={leaveSelection} disabled={removing} /></View></View>}
    {menu && <Sheet title={street(menu)} close={closeMenu}>{visibleActions(menu).map(item => <Pressable key={item.key} accessibilityRole="menuitem" accessibilityLabel={actionLabel(item, menu)} disabled={removing || pending.has(menu.id)} style={ui.button} onPress={() => void action(menu, item)}><Text style={[ui.buttonText, item.key === 'remove' && { color: theme.colors['no-text'] }]}>{actionLabel(item, menu)}</Text></Pressable>)}</Sheet>}
    {confirmation && <Sheet title={confirmation === 'bulk' ? selectHomesCopy.title(removable) : homeCopy.removeTitle(street(confirmation))} close={() => { if (removing) return; const id = confirmation !== 'bulk' ? confirmation.id : null; setConfirmation(null); requestAnimationFrame(() => focusNative(id ? moreNodes.current.get(id) ?? null : removeButton.current)); }}>
      <Text style={ui.text}>{confirmation === 'bulk' ? selectHomesCopy.body(removable) : homeCopy.removeBody}</Text>
      {confirmation === 'bulk' && kept > 0 && <Text style={ui.text}>{selectHomesCopy.kept(kept, removable)}</Text>}
      {notice && <Text accessibilityLiveRegion="polite" style={ui.text}>{notice}</Text>}
      {notice === selectHomesCopy.uncertain && <ActionButton label={nativeHomesCopy.reload} disabled={removing || disabled} onPress={() => { setConfirmation(null); setNotice(''); void reload(true); }} />}
      <ActionButton label={confirmation === 'bulk' ? selectHomesCopy.confirm(removable) : homeCopy.removeConfirm} destructive disabled={removing || disabled || (confirmation === 'bulk' && !removable)} onPress={() => void remove()} />
    </Sheet>}
  </View>;
  function renderHome(home: Home) {
    return <HomeCard key={home.id} home={home} client={client} selectMode={selectMode} selected={selected.has(home.id)} pending={pending.has(home.id) || removing || disabled} voteUnknown={unknownVotes.has(home.id)} open={() => { const item = home.actions.find(action => action.key === 'open'); if (item?.href) navigate(item.href, 'push'); }} menu={() => openMenu(home)} action={item => void action(home, item)} vote={value => void vote(home, value)} toggle={() => setSelected(previous => { const next = new Set(previous); if (!next.delete(home.id)) next.add(home.id); return next; })} cardRef={node => { if (node) cardNodes.current.set(home.id, node); else cardNodes.current.delete(home.id); }} moreRef={node => { if (node) moreNodes.current.set(home.id, node); else moreNodes.current.delete(home.id); }} />;
  }
}
