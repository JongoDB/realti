import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { HomesListData } from '../../../lib/api/v1/homes';
import { homeSortLabels } from '../../../lib/copy';
import { filterHomeTypes, filterStatuses, listCopy } from '../../../lib/copy/list';
import { nativeHomesCopy } from '../../../lib/copy/native';
import { ActionButton, Sheet, ui } from './homes-ui';

type Filters = HomesListData['state']['filters'];
type Option = { value: string; label: string };
const copy = listCopy.filters;

function emptyFilters(): Filters {
  return { myVote: 'any', status: 'any', propertyType: 'any', site: 'any', addedBy: 'any', minBeds: '', minBaths: '', maxPrice: '', addedFrom: '', addedThrough: '' };
}

function Choice({ label, value, options, choose, empty = 'any', anyLabel = copy.any }: {
  label: string; value: string; options: readonly Option[]; choose(value: string): void; empty?: string; anyLabel?: string;
}) {
  return <View style={{ gap: 4 }}>
    <Text style={ui.text}>{label}</Text>
    <View style={ui.row}>{[{ value: empty, label: anyLabel }, ...options].map(option => <ActionButton
      key={option.value} label={nativeHomesCopy.choose(label, option.label)} selected={(value || empty) === option.value}
      onPress={() => choose(option.value)} />)}</View>
  </View>;
}

export function HomesControls({ data, change }: {
  data: Pick<HomesListData, 'state' | 'savers' | 'counts'>;
  change(values: Record<string, string>): void;
}) {
  const [open, setOpen] = useState<'sort' | 'filters' | null>(null);
  const [draft, setDraft] = useState<Filters>({ ...data.state.filters });
  const [group, setGroup] = useState(data.state.group);
  const active = Object.values(data.state.filters).filter(value => value.trim() !== '' && value !== 'any').length;
  const sortLabel = Object.entries(homeSortLabels).find(([key]) => key === data.state.sort)?.[1];
  const set = (key: keyof Filters, value: string) => setDraft(current => ({ ...current, [key]: value }));
  function filters() {
    setDraft({ ...data.state.filters });
    setGroup(data.state.group);
    setOpen('filters');
  }
  return <View style={ui.row}>
    <ActionButton label={sortLabel ? listCopy.sort.button(sortLabel) : listCopy.sort.menu} onPress={() => setOpen('sort')} />
    <ActionButton label={copy.button(active)} onPress={filters} />
    {open === 'sort' && <Sheet title={listCopy.sort.menu} close={() => setOpen(null)}>
      {Object.entries(homeSortLabels).map(([sort, label]) => <ActionButton key={sort} label={label} selected={data.state.sort === sort}
        onPress={() => { change({ sort }); setOpen(null); }} />)}
    </Sheet>}
    {open === 'filters' && <Sheet title={copy.title} close={() => setOpen(null)}>
      <Text style={ui.muted}>{copy.description}</Text>
      <Choice label={copy.beds} value={draft.minBeds} empty="" choose={value => set('minBeds', value)}
        options={['1', '2', '3', '4', '5'].map(value => ({ value, label: `${value}+` }))} />
      <Choice label={copy.baths} value={draft.minBaths} empty="" choose={value => set('minBaths', value)}
        options={['1', '1.5', '2', '3', '4'].map(value => ({ value, label: `${value}+` }))} />
      <View style={{ gap: 4 }}>
        <Text style={ui.text}>{copy.maxPrice}</Text>
        <TextInput accessibilityLabel={copy.maxPrice} accessibilityHint={copy.maxPriceHint} value={draft.maxPrice} onChangeText={value => set('maxPrice', value)}
          placeholder={copy.noMax} inputMode="decimal" style={ui.input} />
        <Text style={ui.muted}>{copy.maxPriceHint}</Text>
      </View>
      <Choice label={copy.myVote} value={draft.myVote} choose={value => set('myVote', value)}
        options={(['yes', 'maybe', 'no', 'unvoted'] as const).map(value => ({ value, label: copy.votes[value] }))} />
      <Choice label={copy.status} value={draft.status} choose={value => set('status', value)}
        options={[...filterStatuses, { value: 'not_entered', label: copy.notEntered }]} />
      <Choice label={copy.homeType} value={draft.propertyType} choose={value => set('propertyType', value)}
        options={[...filterHomeTypes, { value: 'not_entered', label: copy.notEntered }]} />
      <Choice label={copy.site} value={draft.site} choose={value => set('site', value)}
        options={(['zillow', 'redfin', 'realtor', 'other'] as const).map(value => ({ value, label: copy.sites[value] }))} />
      <Choice label={copy.addedBy} value={draft.addedBy} anyLabel={copy.anyone} choose={value => set('addedBy', value)}
        options={data.savers.map(saver => ({ value: saver.userId, label: saver.formerMember ? copy.formerMember(saver.name) : saver.name }))} />
      <Text style={ui.text}>{copy.added}</Text>
      {([['addedFrom', copy.addedFrom], ['addedThrough', copy.addedThrough]] as const).map(([key, label]) => <View key={key} style={{ gap: 4 }}>
        <Text style={ui.text}>{label}</Text>
        <TextInput accessibilityLabel={label} accessibilityHint={nativeHomesCopy.dateHint} placeholder={nativeHomesCopy.dateHint}
          value={draft[key]} onChangeText={value => set(key, value)} keyboardType="numbers-and-punctuation" autoCorrect={false} autoCapitalize="none" style={ui.input} />
      </View>)}
      <Choice label={copy.groupBy} value={group} empty="" anyLabel={copy.groupNone} choose={setGroup}
        options={(['city', 'status', 'type', 'site', 'added'] as const).map(value => ({ value, label: copy.groups[value] }))} />
      <ActionButton label={copy.clear} onPress={() => { setDraft(emptyFilters()); setGroup(''); }} />
      <ActionButton label={nativeHomesCopy.applyFilters} onPress={() => { change({ ...draft, group }); setOpen(null); }} />
    </Sheet>}
  </View>;
}
