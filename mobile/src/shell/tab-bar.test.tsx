import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { TabBar } from './tab-bar';
import { playHaptic } from './haptics';
import type { NavItem } from '../../../lib/native/bridge';

jest.mock('expo-symbols', () => ({ SymbolView: jest.requireActual('react-native').View }));
jest.mock('./haptics', () => ({ playHaptic: jest.fn() }));
const root = '/s/12345678-1234-1234-1234-123456789abc';
const nav: NavItem[] = [
  { key: 'homes', label: 'Homes', href: root, current: true },
  { key: 'offers', label: 'Offers', href: `${root}/offers`, current: false, badge: 2 },
  { key: 'add', label: 'Add home', href: `${root}/new`, current: false },
  { key: 'brief', label: 'Brief', href: `${root}/brief`, current: false },
  { key: 'people', label: 'People', href: `${root}/people`, current: false },
];
describe('docs/specs/native-apps.md', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  it.each(['ios', 'android'] as const)('preserves native tab semantics on %s', async platform => {
    jest.replaceProperty(Platform, 'OS', platform);
    await render(<TabBar nav={nav} bottomInset={0} navigate={jest.fn()} scrollTop={jest.fn()} />);
    const role = platform === 'ios' ? 'button' : 'tab';
    expect(screen.getAllByRole(role)).toHaveLength(nav.length);
    const bar = screen.getByTestId('native-tab-bar');
    expect(bar.props.accessibilityRole).toBe('tabbar');
    expect(bar.props.accessible).toBe(false);
    for (const item of nav) {
      const label = item.key === 'offers' ? 'Offers, 2 waiting' : item.label;
      expect(screen.getByTestId(`native-tab-${item.key}`)).toBe(screen.getByRole(role, { name: label, selected: item.current }));
    }
  });
  it('renders exactly the role items with selected and waiting VoiceOver semantics', async () => {
    const go = jest.fn(); const scrollTop = jest.fn();
    const view = await render(<TabBar nav={nav} bottomInset={34} navigate={go} scrollTop={scrollTop} />);
    expect(screen.getAllByRole('button')).toHaveLength(5);
    expect(screen.getByTestId('native-tab-bar').props.accessibilityRole).toBe('tabbar');
    expect(screen.getByTestId('native-tab-bar').props.accessible).not.toBe(true);
    expect(screen.getByTestId('native-tab-homes')).toBe(screen.getByRole('button', { name: 'Homes', selected: true }));
    expect(screen.getByTestId('native-tab-brief')).toBe(screen.getByRole('button', { name: 'Brief', selected: false }));
    expect(screen.getByRole('button', { name: 'Homes', selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Offers, 2 waiting' }));
    expect(go).toHaveBeenLastCalledWith(`${root}/offers`, 'replace');
    await fireEvent.press(screen.getByRole('button', { name: 'Add home' }));
    expect(go).toHaveBeenLastCalledWith(`${root}/new`, 'push');
    await fireEvent.press(screen.getByRole('button', { name: 'Homes' }));
    expect(scrollTop).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledTimes(2);
    expect(playHaptic).toHaveBeenCalledTimes(2);
    await view.rerender(<TabBar nav={nav.filter(item => item.key !== 'offers')} bottomInset={0} navigate={go} scrollTop={scrollTop} />);
    expect(screen.queryByRole('button', { name: 'Offers, 2 waiting' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(4);
  });

  it.each([null, []])('hides the entire bar for %s', async nav => {
    await render(<TabBar nav={nav} bottomInset={34} navigate={jest.fn()} scrollTop={jest.fn()} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId('native-tab-bar')).toBeNull();
  });
});
