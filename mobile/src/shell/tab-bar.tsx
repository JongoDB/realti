import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import type { NavItem } from '../../../lib/native/bridge';
import { frameCopy } from '../../../lib/copy';
import { theme } from '../theme';
import { playHaptic } from './haptics';

const symbols = { homes: 'house', offers: 'doc.text', add: 'plus', plan: 'list.bullet.rectangle', brief: 'checklist', people: 'person.2' } as const;
export function TabBar({ nav, bottomInset, navigate, scrollTop }: {
  nav: NavItem[] | null; bottomInset: number;
  navigate(href: string, mode: 'replace' | 'push'): void; scrollTop(): void;
}) {
  if (!nav?.length) return null;
  const addIndex = nav.findIndex(item => item.key === 'add');
  // RN 0.88 Fabric gives 'tab' no UIKit trait on iOS; preserve button semantics.
  // https://github.com/react-navigation/react-navigation/blob/main/packages/bottom-tabs/src/views/BottomTabItem.tsx#L335-L337
  const itemRole = Platform.OS === 'ios' ? 'button' : 'tab';
  const renderItem = (item: NavItem) => <Pressable key={item.key} testID={`native-tab-${item.key}`} accessibilityRole={itemRole} accessibilityState={{ selected: item.current }}
      accessibilityLabel={item.badge ? frameCopy.waiting(item.label, item.badge) : item.label}
      style={styles.item} onPress={() => {
        if (item.current) scrollTop();
        else { void playHaptic('selection'); navigate(item.href, item.key === 'add' ? 'push' : 'replace'); }
      }}>
      <View style={[styles.icon, item.current && styles.current, item.key === 'add' && styles.add]}>
        <SymbolView name={symbols[item.key]} size={22} tintColor={item.key === 'add' ? theme.colors.surface : item.current ? theme.colors.brand : theme.colors.muted}
          accessible={false} />
        {item.badge ? <View style={styles.badge}><Text style={styles.badgeLabel}>{item.badge}</Text></View> : null}
      </View>
      <Text style={[styles.label, { color: item.current ? theme.colors.brand : theme.colors.muted }]}>{item.label}</Text>
    </Pressable>;
  return <View testID="native-tab-bar" accessibilityRole="tabbar" accessible={false} style={[styles.bar, { paddingBottom: bottomInset }]}>
    {addIndex < 0 ? nav.map(renderItem) : <>
      <View style={styles.side}>{nav.slice(0, addIndex).map(renderItem)}</View>
      {renderItem(nav[addIndex])}
      <View style={styles.side}>{nav.slice(addIndex + 1).map(renderItem)}</View>
    </>}
  </View>;
}
const styles = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: theme.colors.surface, borderTopColor: theme.colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  side: { flex: 2, flexDirection: 'row' },
  item: { flex: 1, height: 60, alignItems: 'center', justifyContent: 'center', gap: 2 },
  icon: { width: 52, height: 30, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  current: { backgroundColor: theme.colors['brand-tint'] },
  add: { backgroundColor: theme.colors.brand, width: 44, height: 44, borderRadius: theme.controlRadius, marginTop: -14 },
  label: { fontSize: 11, fontWeight: '500' },
  badge: { position: 'absolute', right: 8, top: 0, height: 16, minWidth: 16, borderRadius: 8, backgroundColor: theme.colors.no, paddingHorizontal: 4, justifyContent: 'center' },
  badgeLabel: { fontSize: 10, textAlign: 'center', color: theme.colors.surface },
});
