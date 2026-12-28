import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Switch, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { validZones, hidden, radii } from './privacyGeometry';
import { ink, ui, StateCard, useNestedBack, feedback } from './Design';

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export function useZones(accountId, gps) {
  const key = 'privacy.v1.' + (accountId || 'guest');
  // The display preference never changes protection or the stored zone list.
  const displayKey = key + '.overlay';
  const [display, setDisplay] = useState({});
  const writingDisplay = useRef(false);
  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(displayKey, options).then(value => {
      if (active) setDisplay({ key: displayKey, visible: value === null || value === '1' });
    }).catch(() => {
      if (active) setDisplay({ key: displayKey, visible: false });
    });
    return () => { active = false; };
  }, [displayKey]);
  const showZones = display.key === displayKey && display.visible;
  const toggleZones = async visible => {
    if (writingDisplay.current || display.key !== displayKey) return;
    writingDisplay.current = true;
    setDisplay({ key: displayKey, visible, busy: true });
    try {
      await SecureStore.setItemAsync(displayKey, visible ? '1' : '0', options);
      setDisplay({ key: displayKey, visible });
    } catch {
      setDisplay(display);
      Alert.alert('Could not save map preference', 'Your privacy zones are still active.');
    } finally { writingDisplay.current = false; }
  };
  const [record, setRecord] = useState({});
  const [attempt, retry] = useState(0);
  const saving = useRef(false);
  const current = useRef(null);
  const zones = record.key === key ? record.zones : null;
  current.current = zones;
  useEffect(() => {
    let alive = true;
    SecureStore.getItemAsync(key, options).then(raw => {
      const list = raw === null ? [] : JSON.parse(raw);
      if (!validZones(list)) throw Error();
      if (alive) setRecord({ key, zones: list });
    }).catch(() => { if (alive) setRecord({ key, error: true }); });
    return () => { alive = false; current.current = null; };
  }, [key, attempt]);
  const save = async list => {
    if (!zones || saving.current || !validZones(list)) return false;
    saving.current = true;
    setRecord({ key, busy: true });
    current.current = null;
    try {
      await SecureStore.setItemAsync(key, JSON.stringify(list), options);
      setRecord({ key, zones: list });
      feedback(true);
      return true;
    } catch {
      setRecord({ key, error: true });
      Alert.alert('Changes not saved', 'Sharing is paused. Reload your saved zones and try again.');
      return false;
    } finally { saving.current = false; }
  };
  const social = useMemo(() => ({
    hides(fix) {
      if (!current.current || !fix) return true;
      const rounded = fix.point.map(n => Number(n.toFixed(4)));
      return hidden(current.current, fix.point, rounded, fix.accuracy);
    },
    get reason() {
      if (!current.current) return 'loading';
      const fix = gps.current;
      if (!fix || Date.now() - fix.timestamp > 8000 || !(fix.accuracy > 0 && fix.accuracy <= 35)) return 'gps';
      return hidden(current.current, fix.point, fix.point, fix.accuracy) ? 'zone' : null;
    },
    get blocked() {
      const fix = gps.current;
      return !current.current || Boolean(current.current.length && (!fix || !Number.isFinite(fix.accuracy) ||
        fix.accuracy <= 0 || fix.accuracy > 35 || this.hides(fix)));
    },
    get current() { return this.blocked ? null : gps.current; },
  }), [gps]);
  return { zones, social, save, showZones, toggleZones, displayBusy: display.key !== displayKey || !!display.busy,
    error: record.key === key && record.error, reload: () => retry(n => n+1) };
}

export function ZoneEditor({ privacy, shortcuts, near, cache, Search, Button, backRef }) {
  const [draft, edit] = useState(null);
  const { zones, save, error, reload } = privacy;
  useNestedBack(backRef, draft ? () => edit(null) : null);
  if (!zones) return <StateCard loading={!error} title={error ? 'Sharing paused' : 'Checking privacy zones…'}
    detail={error ? 'Unlock your device and reload your saved zones.' : undefined} retry={error ? reload : null} />;
  const apply = async next => { if (await save(next)) edit(null); };
  const begin = (kind, index = -1) => {
    const previous = zones[index];
    const place = previous ? { label: 'Saved centre', point: previous.point } : shortcuts[kind];
    edit({ kind, index, place, radius: previous?.radius ?? 250 });
  };
  return <View style={ui.card}>
    <Text style={ui.title}>Privacy zones</Text>
    <Text style={ui.detail}>Hide live pins and pause encounters here. Sharing resumes outside if enabled. Shared images omit these roads. Plans crossing a zone can’t be sent.</Text>
    {!draft && <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
        <Text style={[ui.label, { flex: 1 }]}>Show privacy zones on map</Text>
        <Switch accessibilityLabel="Show privacy zones on map" value={privacy.showZones}
          onValueChange={privacy.toggleZones} disabled={privacy.displayBusy} trackColor={{ true: '#087F96' }} />
      </View>
      <Text style={ui.detail}>Only you see the circles. Hiding them keeps your zones active.</Text>
    </>}
    {draft ? <>
      <Search title={draft.kind} near={near} cache={cache} selected={draft.place} placeholder="Search for an address"
        onSelect={place => edit({ ...draft, place })} />
      <Text style={ui.detail}>Hide within</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {radii.map(radius => <Pressable key={radius} accessibilityRole="radio" accessibilityState={{ selected: draft.radius === radius }}
          style={[ui.action, { paddingHorizontal: 10 }, draft.radius === radius && { borderColor: ink.navigation }]}
          onPress={() => { feedback(); edit({ ...draft, radius }); }}>
          <Text style={[ui.label, draft.radius === radius && { color: ink.navigation }]}>{radius === 1000 ? '1 km' : radius + ' m'}</Text>
        </Pressable>)}
      </View>
      <Button primary label="Save zone" disabled={!draft.place?.point} onPress={() => {
        const next = [...zones];
        next[draft.index < 0 ? next.length : draft.index] = { kind: draft.kind, point: draft.place.point, radius: draft.radius };
        void apply(next);
      }} />
      <Button label="Cancel" onPress={() => edit(null)} />
      {draft.index >= 0 && <Button destructive label="Remove zone" onPress={() => Alert.alert('Remove privacy zone?',
        'Live sharing can resume here immediately.', [{ text: 'Cancel' }, { text: 'Remove', style: 'destructive',
          onPress: () => apply(zones.filter((_,i) => i !== draft.index)) }])} />}
    </> : <>
      {zones.map((zone, i) => <Button key={i} label={zone.kind + (zone.kind === 'Custom' ? ' ' + (i+1) : '') + ' · ' + zone.radius + ' m  ›'}
        onPress={() => begin(zone.kind, i)} />)}
      {zones.length < 10 && ['Home','Work','Custom'].filter(k => k === 'Custom' || !zones.some(z => z.kind === k))
        .map(k => <Button key={k} label={'Add ' + k.toLowerCase() + ' zone'} onPress={() => begin(k)} />)}
    </>}
    <Text style={ui.detail}>Saved on this device only. Changing a shortcut won’t move a zone. Private history, discovery, earlier shares and photos are unchanged.</Text>
  </View>;
}
