import { useEffect, useRef, useState, type ReactNode, type ComponentRef, type Ref } from 'react';
import { AccessibilityInfo, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View, type AccessibilityActionEvent, type ImageSourcePropType } from 'react-native';
import type { HomesListData } from '../../../lib/api/v1/homes';
import { cardGallery, statusPhrase } from '../../../lib/native/homes';
import { homeCopy, listingSiteName } from '../../../lib/copy';
import { listCopy } from '../../../lib/copy/list';
import { planCopy } from '../../../lib/copy/plan';
import { nativeHomesCopy } from '../../../lib/copy/native';
import { selectHomesCopy } from '../../../lib/copy/select-homes';
import { tileCopy } from '../../../lib/copy/tile-menus';
import type { createHomesClient } from '../api/homes';
import { theme } from '../theme';

export type Home = HomesListData['homes'][number];
export type HomeAction = Home['actions'][number];
export type HomesClient = ReturnType<typeof createHomesClient>;
export function street(home: Home) { return home.addressLine || home.displayHost; }
function statusLabel(status: Home['status']) {
  if (!status) return null;
  const phrase = statusPhrase(status);
  return typeof phrase === 'string' ? phrase : status;
}
export function site(home: Home) {
  return home.source === 'zillow' || home.source === 'redfin' || home.source === 'realtor' ? listingSiteName(home.source) ?? home.displayHost : home.displayHost;
}
export function actionLabel(action: HomeAction, home: Home) {
  switch (action.key) {
    case 'open': return listCopy.card.openHome;
    case 'plan': return planCopy.viewHome;
    case 'open-new-tab': return tileCopy.openNewTab;
    case 'listing': return listCopy.card.openOn(site(home));
    case 'copy-address': return listCopy.card.copyAddress;
    case 'edit': return tileCopy.editFacts;
    case 'select': return selectHomesCopy.select;
    case 'remove': return listCopy.card.remove;
  }
}
export function visibleActions(home: Home) { return home.actions.filter(action => action.key !== 'open-new-tab'); }
export function focusNative(node: ComponentRef<typeof View> | null) { if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus'); }
export function ActionButton({ label, onPress, selected, disabled, destructive, testID, buttonRef, text }: { label: string; onPress(): void; selected?: boolean; disabled?: boolean; destructive?: boolean; testID?: string; text?: string; buttonRef?: Ref<ComponentRef<typeof View>> }) {
  return <Pressable ref={buttonRef} testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ ...(selected === undefined ? {} : { selected }), disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress} style={[ui.button, selected && ui.selected, disabled && { opacity: 0.5 }]}>
    <Text style={[ui.buttonText, destructive && { color: theme.colors['no-text'] }]}>{text ?? label}</Text>
  </Pressable>;
}
// No animation, including when Reduce Motion is enabled. Modal keeps the background inert.
export function Sheet({ title, children, close, cancelRef }: { title: string; children: ReactNode; close(): void; cancelRef?: Ref<ComponentRef<typeof View>> }) {
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  return <Modal transparent animationType="none" onRequestClose={close} onShow={() => focusNative(titleRef.current)}>
    <View style={ui.scrim} accessibilityViewIsModal onAccessibilityEscape={close}>
      <View style={ui.sheet}><ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={ui.sheetContent}>
        <Text ref={titleRef} accessibilityRole="header" style={ui.heading}>{title}</Text>
        {children}
        <ActionButton label={homeCopy.cancel} onPress={close} buttonRef={cancelRef} />
      </ScrollView></View>
    </View>
  </Modal>;
}
function Photo({ url, home, client }: { url: string; home: Home; client: HomesClient }) {
  const [source, setSource] = useState<ImageSourcePropType>();
  useEffect(() => {
    let active = true;
    void client.photoSource(url).then(value => { if (active) setSource(value); }).catch(() => {});
    return () => { active = false; };
  }, [client, url]);
  return source ? <Image source={source} accessibilityLabel={nativeHomesCopy.photo(street(home))} style={ui.photo} resizeMode="cover" /> : <View style={ui.photo} />;
}
export function HomeCard({ home, client, selectMode, selected, pending, voteUnknown = false, open, menu, action, vote, toggle, cardRef, moreRef }: {
  home: Home; client: HomesClient; selectMode: boolean; selected: boolean; pending: boolean; voteUnknown?: boolean;
  open(): void; menu(): void; action(action: HomeAction): void; vote(value: 'yes' | 'maybe' | 'no'): void; toggle(): void;
  cardRef?: Ref<ComponentRef<typeof View>>; moreRef?: Ref<ComponentRef<typeof View>>;
}) {
  const name = street(home);
  const status = statusLabel(home.status);
  const voteSummary = voteUnknown ? nativeHomesCopy.voteUnknown : homeCopy.voteSummary(home.tally);
  const gallery = cardGallery(home);
  const actions = visibleActions(home);
  const accessibilityAction = (event: AccessibilityActionEvent) => {
    const key = event.nativeEvent.actionName;
    if (key === 'more') { menu(); return; }
    const chosen = actions.find(item => item.key === key);
    if (chosen) action(chosen);
  };
  const content = <>
    {!selectMode && (gallery.slides.length ? <FlatList horizontal showsHorizontalScrollIndicator={false} data={gallery.slides} initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3} keyExtractor={slide => slide.id} getItemLayout={(_data, index) => ({ length: 275, offset: 275 * index, index })} renderItem={({ item }) => <Photo url={item.url} home={home} client={client} />} /> : <Text style={ui.muted}>{homeCopy.noPhoto}</Text>)}
    <View style={ui.cardBody}>
      {!selectMode && gallery.total > gallery.slides.length && <ActionButton label={homeCopy.seeAllPhotosOf(gallery.total, name)} onPress={open} />}
      {!selectMode && <View style={ui.row}>{status !== null && <Text testID={`native-home-status-${home.id}`} style={ui.muted}>{status}</Text>}<View style={{ marginLeft: 'auto' }}><ActionButton label={listCopy.card.more(name)} onPress={menu} text="•••" buttonRef={moreRef} testID={`native-home-more-${home.id}`} /></View></View>}
      {selectMode ? <Text style={ui.heading}>{selected ? '☑ ' : '☐ '}{name}</Text> : <Pressable onPress={open} onLongPress={menu} delayLongPress={500} style={ui.button} accessibilityRole="button" accessibilityLabel={nativeHomesCopy.open(name)} accessibilityActions={[...actions.map(item => ({ name: item.key, label: actionLabel(item, home) })), { name: 'more', label: listCopy.card.more(name) }]} onAccessibilityAction={accessibilityAction}><Text style={ui.heading}>{name}</Text></Pressable>}
      <Text style={ui.muted}>{[home.city, home.state, home.zip].filter(Boolean).join(', ')}</Text>
      <Text style={ui.price}>{home.priceCents == null ? homeCopy.priceNotEntered : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(home.priceCents / 100)}</Text>
      <Text style={ui.text}>{[[home.beds, homeCopy.statUnits.beds], [home.baths, homeCopy.statUnits.baths], [home.sqft, homeCopy.statUnits.sqft]].filter(([value]) => value != null).map(([value, unit]) => `${value} ${unit}`).join(' · ')}</Text>
      {home.fitLabel && <Text style={ui.text}>{home.fitLabel}</Text>}{home.bonusLabel && <Text style={ui.muted}>{home.bonusLabel}</Text>}
      {home.briefFailLabels.map(label => <Text key={label} style={ui.muted}>{label}</Text>)}
      <Text accessible accessibilityLabel={`${listCopy.card.voteOn(name)}. ${voteSummary}`} style={ui.muted}>{voteSummary}</Text>
      {voteUnknown && <Text accessibilityLiveRegion="polite" style={ui.muted}>{nativeHomesCopy.voteUncertain}</Text>}
      {!selectMode && <View style={ui.row}>{(['yes', 'maybe', 'no'] as const).map(value => <ActionButton key={value} label={nativeHomesCopy.vote(homeCopy.vote[value], name)} text={homeCopy.vote[value]} selected={!voteUnknown && home.myVote === value} disabled={pending || voteUnknown} onPress={() => vote(value)} testID={`native-home-vote-${value}-${home.id}`} />)}</View>}
    </View>
  </>;
  return selectMode ? <Pressable ref={cardRef} testID={`native-home-${home.id}`} accessibilityRole="checkbox" accessibilityLabel={selectHomesCopy.checkbox(name)} accessibilityState={{ checked: selected, disabled: pending }} disabled={pending} onPress={toggle} style={[ui.card, selected && ui.selected]}>{content}</Pressable> : <Pressable ref={cardRef} testID={`native-home-${home.id}`} accessible={false} onPress={open} onLongPress={menu} delayLongPress={500} style={ui.card}>{content}</Pressable>;
}
export const ui = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.colors.ground }, content: { padding: 16, gap: 16, paddingBottom: 24 },
  button: { minWidth: 44, minHeight: 44, paddingHorizontal: 12, paddingVertical: 12, justifyContent: 'center', borderRadius: theme.controlRadius },
  buttonText: { fontSize: 16, color: theme.colors.brand, fontWeight: '600', flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  heading: { color: theme.colors.ink, fontSize: 24, fontWeight: '600', flexShrink: 1 },
  text: { color: theme.colors.ink, fontSize: 16 }, muted: { color: theme.colors.muted, fontSize: 15 },
  price: { fontSize: 24, color: theme.colors.ink, fontWeight: '600' },
  card: { backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.controlRadius, overflow: 'hidden' },
  cardBody: { padding: 12, gap: 10 }, photo: { width: 275, height: 180, backgroundColor: theme.colors.line },
  selected: { backgroundColor: theme.colors['brand-tint'], borderColor: theme.colors.brand, borderWidth: 2 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000066' },
  sheet: { maxHeight: '90%', backgroundColor: theme.colors.surface, borderTopLeftRadius: theme.controlRadius, borderTopRightRadius: theme.controlRadius },
  sheetContent: { padding: 24, gap: 12 }, input: { borderWidth: 1, borderColor: theme.colors.line, borderRadius: theme.controlRadius, minHeight: 44, padding: 12, fontSize: 16, color: theme.colors.ink },
});
