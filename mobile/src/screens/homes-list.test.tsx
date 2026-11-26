import { act, fireEvent, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as Browser from 'expo-web-browser';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { nativeHomesCopy } from '../../../lib/copy/native';
import { HomesList } from './homes-list';
import { homesFixture, root } from './homes-list.fixture';

beforeEach(() => jest.clearAllMocks());
const origin = 'https://realti-beta.jondevs.com';
const props = { path: root, origin, headers: { 'X-Realti-App': '0.2.0/4', 'User-Agent': 'RealtiApp/0.2.0 (4; iPhone; iOS 27)' }, getCookie: async () => 'better-auth.session_token=stored', navigate: jest.fn(), unauthorized: jest.fn() };

describe('docs/specs/native-apps.md', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  it("opening a home's actions shows the role's actions with a medium haptic", async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data: homesFixture() }), { headers: { 'content-type': 'application/json' } }));
    const impact = jest.spyOn(Haptics, 'impactAsync');
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'More actions for 123 Pine St' }));
    expect(screen.getAllByRole('menuitem').map(item => item.props.accessibilityLabel)).toEqual(['Open home', 'View Plan for this home', 'Open on Zillow', 'Copy address', 'Edit facts', 'Select', 'Remove home']);
    expect(impact).toHaveBeenCalledTimes(1);
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Medium);
  });
});

describe('docs/specs/native-apps.md · native list interactions', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  it.each(['buyer', 'partner', 'realtor', 'family'] as const)('offers only the server actions for %s through hold and accessibility', async role => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data: homesFixture(role) }), { headers: { 'content-type': 'application/json' } }));
    const impact = jest.spyOn(Haptics, 'impactAsync');
    await render(<HomesList {...props} />);
    const card = await screen.findByTestId(`native-home-${homesFixture().homes[0].id}`);
    await fireEvent(card, 'longPress');
    const labels = screen.getAllByRole('menuitem').map(item => item.props.accessibilityLabel);
    expect(labels).toEqual(role === 'buyer' || role === 'partner' ? ['Open home', 'View Plan for this home', 'Open on Zillow', 'Copy address', 'Edit facts', 'Select', 'Remove home'] : role === 'realtor' ? ['Open home', 'View Plan for this home', 'Open on Zillow', 'Copy address'] : ['Open home', 'Open on Zillow', 'Copy address']);
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Medium);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    const open = screen.getByRole('button', { name: 'Open home, 123 Pine St' });
    expect(open.props.accessibilityActions.map((action: { label: string }) => action.label)).toEqual([...labels, 'More actions for 123 Pine St']);
    await fireEvent(open, 'accessibilityAction', { nativeEvent: { actionName: 'more' } });
    expect(screen.getAllByRole('menuitem')).toHaveLength(labels.length);
    expect(impact).toHaveBeenCalledTimes(2);
  });
  it('updates a quick vote optimistically and rolls it back with an announcement on failure', async () => {
    let fail!: (response: Response) => void;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, data: homesFixture() }))).mockImplementationOnce(() => new Promise(resolve => { fail = resolve; }));
    const impact = jest.spyOn(Haptics, 'impactAsync');
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(screen.getByRole('button', { name: 'Yes, 123 Pine St', selected: true })).toBeTruthy();
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
    expect(fetcher.mock.calls[1][1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ vote: 'yes' }) });
    await act(async () => fail(new Response(JSON.stringify({ ok: false, code: 'vote_failed' }), { status: 500 })));
    expect(screen.getByRole('button', { name: 'Yes, 123 Pine St', selected: false })).toBeTruthy();
    expect(await screen.findByText("Couldn't save your vote. Your previous vote is still in place.")).toBeTruthy();
    expect(impact).toHaveBeenCalledTimes(1);
  });
});

describe('docs/specs/native-apps.md · responses and removal', () => {
  function json(data: unknown, status = 200, headers: Record<string, string> = {}) { return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } }); }
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
  it.each([[404, 'not_found', 'Page not found'], [500, 'server_error', "Realti isn't responding"], [429, 'vote_rate', 'Too many requests. Try again in a moment.'], [503, 'limit_unavailable', 'We couldn’t check the limit. Try again in a few minutes.']] as const)('shows fixed copy for %s without rendering a raw error code', async (status, code, title) => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: false, code, message: 'private exception' }, status));
    await render(<HomesList {...props} />);
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByText(code)).toBeNull(); expect(screen.queryByText('private exception')).toBeNull();
  });
  it('rechecks the native session after a 401', async () => {
    const unauthorized = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: false, code: 'unauthenticated' }, 401));
    await render(<HomesList {...props} unauthorized={unauthorized} />);
    await waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
  });
  it('waits for Retry-After before enabling Try again', async () => {
    jest.useFakeTimers();
    const intervals = jest.spyOn(globalThis, 'setInterval');
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: false, code: 'limit_unavailable' }, 503, { 'Retry-After': '10' }));
    await render(<HomesList {...props} />);
    await act(async () => {});
    const retry = screen.getByRole('button', { name: 'Try again', disabled: true });
    await fireEvent.press(retry); expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(9_999));
    expect(screen.getByRole('button', { name: 'Try again', disabled: true })).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(1));
    expect(intervals).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again', disabled: false }));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('confirms a single removal, keeps the page on cancel, and counts a retried 404 as removed', async () => {
    const data = homesFixture(); const impact = jest.spyOn(Haptics, 'impactAsync');
    let deletes = 0;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'DELETE') return ++deletes === 1 ? json({ ok: false, code: 'remove_failed' }, 500) : json({ ok: false, code: 'not_found' }, 404);
      return json({ ok: true, data: deletes > 1 ? { ...data, homes: [], counts: { ...data.counts, all: 0 } } : data });
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Remove home' }));
    expect(screen.getByText('Remove 123 Pine St?')).toBeTruthy(); expect(deletes).toBe(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); expect(deletes).toBe(0);
    await fireEvent.press(screen.getByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Remove home' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove home' }));
    expect(await screen.findByText("Couldn't remove this home. Nothing was removed.")).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove home' }));
    expect(await screen.findByText('Removed 1 home.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId(`native-home-${data.homes[0].id}`)).toBeNull());
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(2);
    expect(impact).toHaveBeenCalledTimes(2); // Menu opens only; removal has no haptic.
  });
  it('selects multiple homes, confirms, and reports removed, kept and missing without silently dropping them', async () => {
    const data = homesFixture();
    data.homes.push({ ...data.homes[0], id: '32345678-1234-4234-8234-123456789abc', addressLine: '456 Oak St', canRemove: false, actions: data.homes[0].actions.filter(item => item.key !== 'remove') });
    data.homes.push({ ...data.homes[0], id: '42345678-1234-4234-8234-123456789abc', addressLine: '789 Elm St' });
    let removed = false;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'DELETE') { removed = true; return json({ ok: true, data: { removed: [data.homes[0].id], kept: [data.homes[1].id], missing: [data.homes[2].id] } }); }
      return json({ ok: true, data: removed ? { ...data, homes: [data.homes[1]] } : data });
    });
    const selected = jest.fn(); await render(<HomesList {...props} onSelectionChange={selected} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select' }));
    expect(screen.queryByRole('button', { name: 'Yes, 123 Pine St' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('checkbox', { name: 'Select 456 Oak St', checked: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Remove 2 homes?')).toBeTruthy();
    expect(screen.getByText('1 selected home has an offer request and will stay.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove 2 homes' }));
    expect(await screen.findByText('Removed 1 home. 1 home stays. A request was already sent. 1 home was already removed.')).toBeTruthy();
    expect(JSON.parse(fetcher.mock.calls.find(([, init]) => init?.method === 'DELETE')?.[1]?.body as string)).toEqual({ homeIds: data.homes.map(home => home.id) });
    await waitFor(() => expect(screen.queryAllByRole('checkbox')).toHaveLength(0));
    expect(selected).toHaveBeenLastCalledWith(false);
  });
  it('renders server-normalized query state, brief chips and household counts', async () => {
    const data = homesFixture(); data.state.sort = 'new'; data.state.view = 'turn';
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: true, data }));
    await render(<HomesList {...props} path={`${root}?view=turn&sort=new`} />);
    expect(await screen.findByText('3+ beds')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Your turn (1)', selected: true })).toBeTruthy();
    expect(screen.getByText('Alex · buyer · 1 to vote')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sort, Newest' })).toBeTruthy();
  });
});

describe('docs/specs/native-apps.md · uncertain commands and stale lists', () => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  afterEach(() => jest.restoreAllMocks());
  it('offers Reload after an uncertain removal without treating a first 404 as success', async () => {
    const data = homesFixture(); let attempts = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'DELETE') { attempts++; throw new Error('connection ended after send'); }
      return json({ ok: true, data: attempts ? { ...data, homes: [] } : data });
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Remove home' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove home' }));
    expect(await screen.findByText("Couldn't confirm the result. Reload to see the list.")).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText('Remove 123 Pine St?')).toBeNull());
    expect(screen.queryByTestId(`native-home-${data.homes[0].id}`)).toBeNull();
  });
  it('keeps selection on filter changes and drops only homes no longer shown', async () => {
    const data = homesFixture(); data.homes.push({ ...data.homes[0], id: '32345678-1234-4234-8234-123456789abc', addressLine: '456 Oak St' });
    let filtered = false;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: true, data: filtered ? { ...data, homes: [data.homes[1]] } : data }));
    const view = await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Select all' }));
    filtered = true; await view.rerender(<HomesList {...props} path={`${root}?q=Oak`} />);
    expect(await screen.findByRole('checkbox', { name: 'Select 456 Oak St', checked: true })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Select 123 Pine St' })).toBeNull();
    expect(screen.getByText('1 selected')).toBeTruthy();
  });
  it('ignores a late list response after switching searches', async () => {
    let old!: (value: Response) => void;
    const next = { ...homesFixture(), searchId: '52345678-1234-4234-8234-123456789abc', searchName: 'New household' };
    jest.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise(resolve => { old = resolve; })).mockImplementationOnce(async () => json({ ok: true, data: next }));
    const view = await render(<HomesList {...props} />);
    await view.rerender(<HomesList {...props} path={`/s/${next.searchId}`} />);
    expect(await screen.findByText('New household')).toBeTruthy();
    await act(async () => old(json({ ok: true, data: homesFixture() })));
    expect(screen.getByText('New household')).toBeTruthy(); expect(screen.queryByText('Our next home')).toBeNull();
  });
});

describe('docs/specs/native-apps.md · action destinations and refresh', () => {
  const json = (value: unknown) => new Response(JSON.stringify(value));
  afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
  it.each([['Open home', '/homes/'], ['Edit facts', '/homes/'], ['View Plan for this home', '/plan?homeId=']] as const)('opens %s in the existing web history', async (label, path) => {
    const navigate = jest.fn();
    const data = homesFixture();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: true, data }));
    await render(<HomesList {...props} navigate={navigate} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: label }));
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining(`${root}${path}`), 'push');
    expect(navigate).toHaveBeenCalledWith(data.homes[0].actions.find(action => action.key === (label === 'Edit facts' ? 'edit' : label === 'Open home' ? 'open' : 'plan'))?.href, 'push');
  });
  it('copies the exact formatted address and opens Listing in the in-app browser', async () => {
    const data = homesFixture();
    const copy = jest.spyOn(Clipboard, 'setStringAsync').mockResolvedValue(true);
    const browser = jest.spyOn(Browser, 'openBrowserAsync');
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: true, data }));
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Copy address' }));
    expect(copy).toHaveBeenCalledWith(data.homes[0].formattedAddress);
    expect(await screen.findByText('Copied')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'More actions for 123 Pine St' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Open on Zillow' }));
    expect(browser).toHaveBeenCalledWith(data.homes[0].canonicalUrl);
  });
  it('clears an existing vote with DELETE and announces the result', async () => {
    const data = homesFixture(); data.homes[0].myVote = 'yes'; let cleared = false;
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'DELETE') { cleared = true; return json({ ok: true, data: {} }); }
      return json({ ok: true, data: cleared ? { ...data, homes: [{ ...data.homes[0], myVote: null }] } : data });
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St', selected: true }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Vote cleared'));
    expect(fetcher.mock.calls[1][1]).toMatchObject({ method: 'DELETE', body: undefined });
    expect(screen.getByRole('button', { name: 'Yes, 123 Pine St', selected: false })).toBeTruthy();
  });
  it('uses authenticated sources for private photos and no cookies for listing images', async () => {
    const data = homesFixture(); data.homes[0].coverPhotoUrl = `/api/photos/${data.homes[0].id}`;
    data.homes[0].uploadedPhotos = [{ id: data.homes[0].id, url: data.homes[0].coverPhotoUrl, addedBy: 'Alex', mine: true }]; data.homes[0].uploadedPhotoCount = 1;
    data.homes[0].listingPhotoUrls = ['https://photos.zillowstatic.com/listing.jpg'];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: true, data }));
    await render(<HomesList {...props} />);
    await waitFor(() => {
      const images = screen.getAllByLabelText('Photo of 123 Pine St');
      expect(images).toHaveLength(2);
      expect(images[1].props.source).toEqual({ uri: `${origin}${data.homes[0].coverPhotoUrl}`, headers: { ...props.headers, Cookie: 'better-auth.session_token=stored' } });
      expect(images[0].props.source.headers).toBeUndefined();
    });
  });
  it('refreshes only after ten or more minutes in the background', async () => {
    let change!: (state: AppStateStatus) => void;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => { change = listener; return { remove: jest.fn() }; });
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ok: true, data: homesFixture() }));
    await render(<HomesList {...props} />);
    await screen.findByTestId('native-homes-list'); jest.useFakeTimers();
    await act(async () => change('background'));
    await act(async () => jest.advanceTimersByTime(599_999)); await act(async () => change('active'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => change('background')); await act(async () => jest.advanceTimersByTime(600_000));
    await act(async () => change('active'));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('docs/specs/native-apps.md · native chrome from v1', () => {
  afterEach(() => jest.restoreAllMocks());
  it('uses exact response chrome and falls back without a badge for an older server', async () => {
    const nav = [{ key: 'homes', label: 'Homes', href: root, current: true }, { key: 'offers', label: 'Offers', href: `${root}/offers`, current: false, badge: 3 }];
    const data = homesFixture('realtor');
    let modern = true;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: true, data: modern ? { ...data, nav } : data })));
    const onNav = jest.fn();
    const view = await render(<HomesList {...props} onNav={onNav} />);
    await waitFor(() => expect(onNav).toHaveBeenCalledWith(nav));
    modern = false; await view.rerender(<HomesList {...props} onNav={onNav} path={`${root}?sort=new`} />);
    await waitFor(() => expect(onNav).toHaveBeenLastCalledWith([
      { key: 'homes', label: 'Homes', href: root, current: true },
      { key: 'offers', label: 'Offers', href: `${root}/offers`, current: false },
      { key: 'add', label: 'Add home', href: `${root}/homes/new`, current: false },
      { key: 'plan', label: 'Plan', href: `${root}/plan`, current: false },
      { key: 'brief', label: 'Brief', href: `${root}/criteria`, current: false },
    ]));
  });
});

describe('docs/specs/native-apps.md · native list resource budget', () => {
  afterEach(() => jest.restoreAllMocks());
  it('does not mount every home and download every photo on the first screen', async () => {
    const data = homesFixture();
    data.homes = Array.from({ length: 40 }, (_, index) => ({ ...data.homes[0], id: `${String(index + 1).padStart(8, '0')}-1234-4234-8234-123456789abc`, addressLine: `${index + 1} Pine St`, coverPhotoUrl: `https://photos.zillowstatic.com/${index}.jpg`, imageUrl: `https://photos.zillowstatic.com/${index}.jpg` }));
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data })));
    await render(<HomesList {...props} />);
    expect(await screen.findByRole('button', { name: 'Open home, 1 Pine St' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open home, 40 Pine St' })).toBeNull();
    expect(screen.getAllByLabelText(/^Photo of /).length).toBeLessThan(40);
  });
});

describe('docs/specs/native-apps.md · photo gallery', () => {
  afterEach(() => jest.restoreAllMocks());
  it('offers the full gallery when a card cannot show all its photos', async () => {
    const data = homesFixture();
    data.homes[0].listingPhotoUrls = Array.from({ length: 12 }, (_, index) => `https://photos.zillowstatic.com/${index}.jpg`);
    data.homes[0].listingPhotoCount = 15;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data })));
    const navigate = jest.fn();
    await render(<HomesList {...props} navigate={navigate} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'See all 15 photos of 123 Pine St' }));
    expect(navigate).toHaveBeenCalledWith(`${root}/homes/${data.homes[0].id}`, 'push');
  });
});

describe('docs/specs/native-apps.md · card and filter intent', () => {
  afterEach(() => jest.restoreAllMocks());
  it('opens a card on tap and opens only its actions on hold', async () => {
    const data = homesFixture(); const navigate = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data })));
    await render(<HomesList {...props} navigate={navigate} />);
    const card = await screen.findByTestId(`native-home-${data.homes[0].id}`);
    await fireEvent.press(card);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(`${root}/homes/${data.homes[0].id}`, 'push');
    await fireEvent(card, 'longPress');
    expect(screen.getByRole('menuitem', { name: 'Remove home' })).toBeTruthy();
    expect(navigate).toHaveBeenCalledTimes(1);
  });
  it('clears the legacy price alias when applying cleared filters', async () => {
    const data = homesFixture(); data.state.filters.maxPrice = '425000';
    const navigate = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data })));
    await render(<HomesList {...props} path={`${root}?maxPriceCents=42500000&sort=new`} navigate={navigate} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Filters, 1 active' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    const url = new URL(navigate.mock.calls[0][0], origin);
    expect(url.searchParams.has('maxPriceCents')).toBe(false);
    expect(url.searchParams.has('maxPrice')).toBe(false);
    expect(url.searchParams.get('sort')).toBe('new');
  });
});

describe('docs/specs/native-apps.md · concurrent votes', () => {
  afterEach(() => jest.restoreAllMocks());
  it('keeps a second optimistic vote while the first revalidates and revalidates both committed results', async () => {
    const data = homesFixture(); data.homes.push({ ...data.homes[0], id: '32345678-1234-4234-8234-123456789abc', addressLine: '456 Oak St' });
    let first!: (value: Response) => void; let second!: (value: Response) => void; let reads = 0;
    const json = (value: unknown) => new Response(JSON.stringify(value));
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'PUT') return new Promise(resolve => { if (String(url).includes(data.homes[0].id)) first = resolve; else second = resolve; });
      reads++; return json({ ok: true, data });
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, 456 Oak St' }));
    data.homes[0].myVote = 'yes';
    await act(async () => first(json({ ok: true, data: {} })));
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByRole('button', { name: 'Yes, 456 Oak St', selected: true })).toBeTruthy();
    data.homes[1].myVote = 'yes';
    await act(async () => second(json({ ok: true, data: {} })));
    await waitFor(() => expect(reads).toBe(3));
    expect(screen.getByRole('button', { name: 'Yes, 123 Pine St', selected: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yes, 456 Oak St', selected: true })).toBeTruthy();
  });
});

describe('docs/specs/native-apps.md · phone navigation', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each([true, false, undefined])('shows All searches only when the server explicitly permits it: %s', async allSearches => {
    const data = { ...homesFixture(), allSearches };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data })));
    const navigate = jest.fn();
    await render(<HomesList {...props} navigate={navigate} />);
    const header = await screen.findByTestId('native-homes-header');
    if (allSearches === true) {
      await fireEvent.press(within(header).getByRole('button', { name: 'All searches' }));
      expect(navigate).toHaveBeenCalledWith('/', 'push');
    } else expect(within(header).queryByRole('button', { name: 'All searches' })).toBeNull();
  });
  it('keeps People in the homes header when it is absent from the primary tabs', async () => {
    const data = homesFixture();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ok: true, data })));
    const navigate = jest.fn(); await render(<HomesList {...props} navigate={navigate} />);
    const header = await screen.findByTestId('native-homes-header');
    await fireEvent.press(within(header).getByRole('button', { name: 'People' }));
    expect(navigate).toHaveBeenCalledWith(`${root}/members`, 'push');
  });
});

describe('docs/specs/native-apps.md · review presentation and refresh', () => {
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['active', 'For sale'], ['pending', 'Pending'], ['contingent', 'Contingent'],
    ['sold', 'Sold'], ['off_market', 'Off market'], ['unsure', 'Not sure'],
    ['future-status', 'future-status'], ['constructor', 'constructor'], ['__proto__', '__proto__'],
  ])('matches the web status phrase for %s and safely renders future values', async (status, phrase) => {
    const data = homesFixture(); data.homes[0].status = status;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: true, data }));
    await render(<HomesList {...props} />);
    expect(await screen.findByText(phrase!)).toBeTruthy();
    if (status && status !== phrase) expect(screen.queryByText(status)).toBeNull();
  });

  it.each([null, ''])('omits status like the web for %j', async status => {
    const data = homesFixture(); data.homes[0].status = status;
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: true, data }));
    await render(<HomesList {...props} />);
    const card = await screen.findByTestId(`native-home-${data.homes[0].id}`);
    expect(within(card).queryByText('Not on file')).toBeNull();
    expect(within(card).queryByTestId(`native-home-status-${data.homes[0].id}`)).toBeNull();
  });

  it('uses a neutral household label for a future member role', async () => {
    const data = homesFixture(); data.householdRail.members[0].role = 'future-role';
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: true, data }));
    await render(<HomesList {...props} />);
    expect(await screen.findByText('Alex · Member · 1 to vote')).toBeTruthy();
    expect(screen.queryByText(/future-role/)).toBeNull();
  });

  it('shows a forbidden list as not found rather than unreachable', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: false, code: 'forbidden' }, 403));
    await render(<HomesList {...props} />);
    expect(await screen.findByText('Page not found')).toBeTruthy();
    expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
  });

  it('exposes the vote context on an accessible element while keeping each vote reachable', async () => {
    const data = homesFixture(); data.homes[0].myVote = 'yes'; data.homes[0].tally = { yes: 1, maybe: 0, no: 0, unvoted: 0 };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: true, data }));
    await render(<HomesList {...props} />);
    const context = await screen.findByLabelText(/^Vote on 123 Pine St/);
    expect(context.props.accessible).toBe(true);
    expect(context.props.accessibilityLabel).toContain('1 yes');
    for (const name of ['Yes', 'Maybe', 'No']) expect(screen.getByRole('button', { name: `${name}, 123 Pine St`, selected: name === 'Yes' })).toBeTruthy();
  });

  it('keeps the mounted list and cards visible while pull-to-refresh is pending', async () => {
    let complete!: (response: Response) => void;
    const data = homesFixture();
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ ok: true, data }))
      .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    await render(<HomesList {...props} />);
    const card = await screen.findByTestId(`native-home-${data.homes[0].id}`);
    const list = screen.getByTestId('native-homes-list');
    const rows = screen.getByTestId('native-homes-scroll');
    const user = userEvent.setup();
    await user.scrollTo(rows, { y: 160, contentSize: { height: 2000, width: 390 }, layoutMeasurement: { height: 600, width: 390 } });
    await user.pullToRefresh(rows);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('native-homes-list')).toBe(list);
    expect(screen.getByTestId(`native-home-${data.homes[0].id}`)).toBe(card);
    expect(screen.getByTestId('native-homes-scroll')).toBe(rows);
    expect(rows.props.refreshControl.props.refreshing).toBe(true);
    await act(async () => complete(json({ ok: true, data: { ...data, searchName: 'Updated household' } })));
    expect(await screen.findByText('Updated household')).toBeTruthy();
    expect(rows.props.refreshControl.props.refreshing).toBe(false);
    expect(screen.getByTestId('native-homes-list')).toBe(list);
  });

  it('provides dedicated shell Back copy', () => {
    expect(nativeHomesCopy.shellBack).toBe('Back');
  });
});

describe('docs/specs/native-apps.md · uncertain vote recovery', () => {
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  afterEach(() => jest.restoreAllMocks());

  it.each((['PUT', 'DELETE'] as const).flatMap(method => (['yes', 'maybe', 'no', null] as const).map(actual => ({ method, actual }))))('reads and announces the saved vote $actual after a sent $method loses its response', async ({ method, actual }) => {
    const data = homesFixture(); let sent = false; let reads = 0;
    if (method === 'DELETE') data.homes[0].myVote = 'yes';
    const announcement = actual ? `Your saved vote is ${actual === 'yes' ? 'Yes' : actual === 'maybe' ? 'Maybe' : 'No'}.` : 'You have no saved vote.';
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === method) { sent = true; throw new Error('response lost after send'); }
      reads++;
      return json({ ok: true, data: sent ? { ...data, homes: [{ ...data.homes[0], myVote: actual }] } : data });
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    await waitFor(() => expect(announce).toHaveBeenCalledWith(announcement));
    for (const value of ['yes', 'maybe', 'no'] as const) expect(screen.getByTestId(`native-home-vote-${value}-${data.homes[0].id}`).props.accessibilityState.selected).toBe(actual === value);
    expect(announce).not.toHaveBeenCalledWith(nativeHomesCopy.voteFailed);
  });

  it('reads the home outside the current filter before announcing its actual vote', async () => {
    const data = homesFixture(); let sent = false;
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'PUT') { sent = true; throw new Error('response lost after send'); }
      return json({ ok: true, data: !sent ? data : { ...data, homes: String(url).includes('?view=turn') ? [] : [{ ...data.homes[0], myVote: 'maybe' }] } });
    });
    await render(<HomesList {...props} path={`${root}?view=turn`} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Your saved vote is Maybe.'));
    expect(fetcher.mock.calls.some(([url, init]) => String(url) === `${origin}/api/v1/searches/${data.searchId}/homes` && init?.method === 'GET')).toBe(true);
    await waitFor(() => expect(screen.queryByTestId(`native-home-${data.homes[0].id}`)).toBeNull());
    expect(announce).not.toHaveBeenCalledWith(nativeHomesCopy.voteFailed);
  });

  it.each(['PUT', 'DELETE'] as const)('keeps an unconfirmed %s vote inline and disables only that vote row when recovery fails', async method => {
    const data = homesFixture();
    if (method === 'DELETE') data.homes[0].myVote = 'yes';
    data.homes.push({ ...data.homes[0], id: '32345678-1234-4234-8234-123456789abc', addressLine: '456 Oak St', myVote: null });
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ ok: true, data }))
      .mockRejectedValue(new Error('connection unavailable'));
    await render(<HomesList {...props} />);
    const list = await screen.findByTestId('native-homes-list');
    const card = screen.getByTestId(`native-home-${data.homes[0].id}`);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    expect(await within(card).findByText('Vote unknown')).toBeTruthy();
    expect(within(card).getByText("Couldn't confirm your vote. Pull to refresh.")).toBeTruthy();
    expect(screen.getByTestId('native-homes-list')).toBe(list);
    expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
    for (const name of ['Yes', 'Maybe', 'No']) expect(screen.getByRole('button', { name: `${name}, 123 Pine St`, disabled: true, selected: false })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Maybe, 456 Oak St', disabled: false })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(fetcher).toHaveBeenCalledTimes(3);
    await fireEvent.press(screen.getByRole('button', { name: 'More actions for 123 Pine St' }));
    expect(screen.getByRole('menuitem', { name: 'Open home' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(announce).toHaveBeenLastCalledWith("Couldn't confirm your vote. Pull to refresh.");
    expect(announce).not.toHaveBeenCalledWith(nativeHomesCopy.voteFailed);
  });

  it('shows an ordinary refresh failure after an unknown vote and restores actual state on retry', async () => {
    const data = homesFixture(); let reads = 0; let available = false;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost');
      if (init?.method === 'DELETE') return json({ ok: true, data: {} });
      if (++reads === 1) return json({ ok: true, data });
      if (!available) throw new Error('read unavailable');
      return json({ ok: true, data: { ...data, homes: [{ ...data.homes[0], myVote: 'maybe' }] } });
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(await screen.findByText('Vote unknown')).toBeTruthy();
    const rows = screen.getByTestId('native-homes-scroll');
    const user = userEvent.setup();
    await user.pullToRefresh(rows);
    expect(await screen.findByText("Couldn't reach Realti")).toBeTruthy();
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    available = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Vote unknown')).toBeNull());
    expect(screen.queryByText("Couldn't confirm your vote. Pull to refresh.")).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Maybe, 123 Pine St', disabled: false, selected: true }));
    expect(fetcher.mock.calls.at(-2)?.[1]?.method).toBe('DELETE');
  });

  it('clears an unknown vote when leaving the search and loads the new search normally', async () => {
    const data = homesFixture(); const next = { ...data, searchId: '52345678-1234-4234-8234-123456789abc', searchName: 'New household', homes: [{ ...data.homes[0], myVote: 'no' }] };
    let reads = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes(next.searchId)) return json({ ok: true, data: next });
      if (init?.method === 'PUT' || ++reads > 1) throw new Error('response unavailable');
      return json({ ok: true, data });
    });
    const view = await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(await screen.findByText('Vote unknown')).toBeTruthy();
    await view.rerender(<HomesList {...props} path={`/s/${next.searchId}`} />);
    expect(await screen.findByText('New household')).toBeTruthy();
    expect(screen.queryByText('Vote unknown')).toBeNull();
    expect(screen.queryByText("Couldn't confirm your vote. Pull to refresh.")).toBeNull();
    expect(screen.getByRole('button', { name: 'No, 123 Pine St', disabled: false, selected: true })).toBeTruthy();
  });

  it('ignores an old recovery response after the search changes', async () => {
    const data = homesFixture(); const next = { ...data, searchId: '52345678-1234-4234-8234-123456789abc', searchName: 'New household' };
    let recovering!: (response: Response) => void;
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    let reads = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost after send');
      if (String(url).includes(next.searchId)) return json({ ok: true, data: next });
      if (++reads === 1) return json({ ok: true, data });
      return new Promise(resolve => { recovering = resolve; });
    });
    const view = await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    await waitFor(() => expect(recovering).toBeDefined());
    await view.rerender(<HomesList {...props} path={`/s/${next.searchId}`} />);
    expect(await screen.findByText('New household')).toBeTruthy();
    await act(async () => recovering(json({ ok: true, data: { ...data, homes: [{ ...data.homes[0], myVote: 'yes' }] } })));
    expect(screen.getByText('New household')).toBeTruthy();
    expect(announce).not.toHaveBeenCalledWith('Your saved vote is Yes.');
  });
});

describe('docs/specs/native-apps.md · RLT-167 uncertain votes do not mask page failures', () => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  const failed = (status: number) => json({ ok: false, code: status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : status === 503 ? 'limit_unavailable' : 'server_error' }, status);
  afterEach(() => jest.restoreAllMocks());

  it.each([403, 404, 500, 503])('shows the normal %s view from an ordinary refresh even while a vote is unknown', async status => {
    const data = homesFixture(); let reads = 0;
    const fetcher = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost after send');
      if (++reads === 1) return json({ ok: true, data });
      if (reads === 2) throw new Error('vote reread unavailable');
      return failed(status);
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(await screen.findByText('Vote unknown')).toBeTruthy();
    await userEvent.setup().pullToRefresh(screen.getByTestId('native-homes-scroll'));
    const title = status === 503 ? 'We couldn’t check the limit. Try again in a few minutes.' : status === 500 ? "Realti isn't responding" : 'Page not found';
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    expect(screen.queryByText('Vote unknown')).toBeNull();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(3);
  });

  it.each([403, 404])('shows terminal %s from the uncertain vote own reread', async status => {
    let reads = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost after send');
      return ++reads === 1 ? json({ ok: true, data: homesFixture() }) : failed(status);
    });
    await render(<HomesList {...props} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(await screen.findByText('Page not found')).toBeTruthy();
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
    expect(screen.queryByText('Vote unknown')).toBeNull();
  });

  it.each(['page', 'vote'] as const)('uses normal session handling for a %s reread 401 while the vote is unknown', async source => {
    let reads = 0;
    const unauthorized = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost after send');
      if (++reads === 1) return json({ ok: true, data: homesFixture() });
      if (source === 'page' && reads === 2) throw new Error('vote reread unavailable');
      return failed(401);
    });
    await render(<HomesList {...props} unauthorized={unauthorized} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    if (source === 'page') {
      expect(await screen.findByText('Vote unknown')).toBeTruthy();
      await userEvent.setup().pullToRefresh(screen.getByTestId('native-homes-scroll'));
    }
    await waitFor(() => expect(unauthorized).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Page not found')).toBeNull();
    expect(screen.queryByText("Couldn't reach Realti")).toBeNull();
  });

  it.each((['page', 'vote'] as const).flatMap(source => [500, 502, 503].map(status => ({ source, status }))))('shows the normal $status view for a $source read after the list was cleared during an uncertain vote', async ({ source, status }) => {
    let rejectVote!: (error: Error) => void;
    let finishPage!: (response: Response) => void;
    let finishVoteRead!: (response: Response) => void;
    let reads = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') return new Promise((_resolve, reject) => { rejectVote = reject; });
      if (++reads === 1) return json({ ok: true, data: homesFixture() });
      return new Promise(resolve => { if (reads === 2) finishPage = resolve; else finishVoteRead = resolve; });
    });
    const view = await render(<HomesList {...props} refreshRequest={0} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Yes, 123 Pine St' }));
    await view.rerender(<HomesList {...props} refreshRequest={1} />);
    expect(screen.getByLabelText('Loading homes')).toBeTruthy();
    await act(async () => rejectVote(new Error('response lost after send')));
    await waitFor(() => expect(finishVoteRead).toBeDefined());
    await act(async () => (source === 'page' ? finishPage : finishVoteRead)(failed(status)));
    expect(await screen.findByText(status === 503 ? 'We couldn’t check the limit. Try again in a few minutes.' : "Realti isn't responding")).toBeTruthy();
    expect(screen.queryByLabelText('Loading homes')).toBeNull();
    expect(screen.queryByTestId('native-homes-list')).toBeNull();
  });

  it.each([500, 503])('keeps a vote-own %s reread inline when the list still has data', async status => {
    let reads = 0;
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost after send');
      return ++reads === 1 ? json({ ok: true, data: homesFixture() }) : failed(status);
    });
    await render(<HomesList {...props} />);
    const list = await screen.findByTestId('native-homes-list');
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, 123 Pine St' }));
    expect(await screen.findByText('Vote unknown')).toBeTruthy();
    expect(screen.getByTestId('native-homes-list')).toBe(list);
    expect(screen.queryByText("Realti isn't responding")).toBeNull();
    expect(announce).toHaveBeenLastCalledWith(nativeHomesCopy.voteUncertain);
    expect(screen.getByRole('button', { name: 'Yes, 123 Pine St', disabled: true, selected: false })).toBeTruthy();
  });

  it('keeps the vote own filtered-page revalidation inline on a nonterminal failure', async () => {
    const data = homesFixture(); let reads = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') throw new Error('response lost after send');
      if (++reads === 1) return json({ ok: true, data });
      if (reads === 2) return json({ ok: true, data: { ...data, homes: [{ ...data.homes[0], myVote: 'yes' }] } });
      return failed(500);
    });
    await render(<HomesList {...props} path={`${root}?sort=new`} />);
    const list = await screen.findByTestId('native-homes-list');
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, 123 Pine St' }));
    await waitFor(() => expect(reads).toBe(3));
    expect(screen.getByTestId('native-homes-list')).toBe(list);
    expect(screen.getByText('Vote unknown')).toBeTruthy();
    expect(screen.queryByText("Realti isn't responding")).toBeNull();
  });
});
