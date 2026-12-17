import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Text, View, Pressable, ScrollView, Alert } from 'react-native';
import { areaEnvelope, areaFeature, contains, middle, nextTargets, traversal } from './experienceData';
import { junctionTileKeys } from './junctionTiles';
import { loadJunctionTile } from './junctionRollout';
import { ui, ink, StateCard } from './Design';
const service =
  'https://services1.arcgis.com/vHnIGBHHqDR6y0CR/arcgis/rest/services/2021_ABS_General_Community_Profile/FeatureServer/5/query';
async function suburbs(point, signal) {
  const response = await fetch(
    service +
      '?f=geojson&geometryType=esriGeometryEnvelope&inSR=4326&outSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SAL_NAME_2021,SAL_CODE_2021&geometry=' +
      areaEnvelope(point),
    { signal },
  );
  const data = await response.json();
  if (!data.features?.length) throw Error('No Australian suburb boundaries available here.');
  return data.features
    .map(areaFeature)
    .filter(Boolean)
    .sort((a, b) => Number(contains(b, point)) - Number(contains(a, point)) || a.name.localeCompare(b.name));
}
async function readArea(area, dist, cancelled) {
  const [w, s, e, n] = area.bounds;
  if (e - w > 0.75 || n - s > 0.75)
    throw Error('This locality is too large for a street-by-street scan. Try Regions.');
  const keys = [
    ...junctionTileKeys([
      [w, s],
      [e, n],
    ]),
  ];
  if (keys.length > 30) throw Error('This area needs too many tiles. Try Regions.');
  const roads = new Map();
  async function worker() {
    while (keys.length && !cancelled()) {
      const tile = await loadJunctionTile(keys.pop());
      if (!tile) continue;
      if (tile.version !== 1 || !Array.isArray(tile.sections)) throw Error('Update road data and retry.');
      for (const { id, line } of tile.sections) {
        if (roads.has(id) || !id.startsWith('junction-v1:') || line.length < 2) continue;
        const point = middle(line, dist);
        if (contains(area, point)) roads.set(id, { id, line, point });
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  if (!roads.size) throw Error('No indexed road sections here yet.');
  return [...roads.values()];
}
export function useLocalExplore({ roads, version, here, dist, save, enabled }) {
  const [open, toggle] = useState(false),
    [areas, list] = useState([]),
    [area, select] = useState(null),
    [data, put] = useState([]),
    [error, fail] = useState(''),
    [mode, filter] = useState('Missing'),
    [busy, wait] = useState(false);
  const token = useRef(0),
    controller = useRef(null);
  useEffect(() => {
    if (!enabled) {
      close();
      put([]);
      list([]);
      select(null);
    }
  }, [enabled]);
  function close() {
    token.current++;
    controller.current?.abort();
    toggle(false);
    wait(false);
  }
  useEffect(
    () => () => {
      token.current++;
      controller.current?.abort();
    },
    [],
  );
  async function load(chosen) {
    const point = here.current;
    if (!point || !enabled) {
      Alert.alert(
        'Suburbs unavailable',
        !enabled
          ? 'Enable road discovery in Settings to use indexed roads.'
          : 'Wait for a GPS fix and retry.',
      );
      return;
    }
    const id = ++token.current;
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    toggle(true);
    wait(true);
    fail('');
    put([]);
    select(chosen || null);
    const timeout = setTimeout(() => c.abort(), 15000);
    try {
      let item = chosen;
      if (!chosen) {
        list([]);
        const options = await suburbs(point, c.signal);
        if (token.current !== id) return;
        list(options);
        item = options[0];
        select(item);
      }
      if (!item) throw Error('No nearby suburbs found.');
      const result = await readArea(item, dist, () => id !== token.current);
      if (id === token.current) put(result);
    } catch (e) {
      if (id === token.current) fail(e.message || 'Could not load suburbs.');
    } finally {
      clearTimeout(timeout);
      if (id === token.current) wait(false);
    }
  }
  const remaining = useMemo(() => data.filter((r) => !roads.current.has(r.id)), [data, version]);
  const lines = useMemo(
    () => (open ? (mode === 'Missing' ? remaining : data).map((r) => r.line) : []),
    [open, mode, data, remaining],
  );
  const unlocked = useMemo(
    () => data.filter((r) => roads.current.has(r.id)).map((r) => r.line),
    [data, version],
  );
  const count = data.length - remaining.length;
  useEffect(() => {
    if (area && data.length && enabled) save({ id: area.id, name: area.name, total: data.length, count });
  }, [count, data, area, enabled]);
  const targets = useMemo(
    () => (open && here.current ? nextTargets(remaining, here.current, dist, 5) : []),
    [open, remaining],
  );
  return {
    unlocked,
    open,
    load,
    close,
    area,
    areas,
    lines,
    mode,
    filter,
    targets,
    via: (points, origin) => traversal(remaining, points, origin, dist),
    count,
    total: data.length,
    error,
    busy,
    remaining: remaining.length,
    complete: !!data.length && !remaining.length,
  };
}
function Link({ label, action, active, disabled }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={action}
      style={[ui.action, { paddingHorizontal: 11 }, active && ui.primary]}
    >
      <Text style={[ui.label, { fontSize: 14 }, active && { color: ink.onAccent }]}>{label}</Text>
    </Pressable>
  );
}
export function Suburbs({ local: l, close, plan, format, here, dist, planning, avoid }) {
  const point = l.targets[0];
  return (
    <View style={[ui.card, { maxHeight: '54%', margin: 10 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[ui.title, { flex: 1 }]}>{l.area?.name || 'Suburbs'}</Text>
        <Link label="Loops" action={close} />
      </View>
      <ScrollView contentContainerStyle={{ gap: 10 }}>
        <ScrollView horizontal contentContainerStyle={{ gap: 7 }}>
          {l.areas.map((a) => (
            <Link
              key={a.id}
              label={a.name}
              active={a.id === l.area?.id}
              disabled={planning}
              action={() => l.load(a)}
            />
          ))}
        </ScrollView>
        {l.busy ? (
          <StateCard title="Checking local roads…" loading />
        ) : l.error ? (
          <StateCard title={l.error} retry={() => l.load(l.area)} />
        ) : (
          <>
            <Text style={ui.title}>
              {l.complete ? '★ Complete' : Math.floor((100 * l.count) / l.total) + '% explored'} · {l.count}/
              {l.total} sections
            </Text>
            <Text style={ui.detail}>
              {l.remaining} left{point && here ? ' · Nearest midpoint ' + format(dist(here, point)) : ''}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {['Missing', 'All roads'].map((m) => (
                <Link key={m} label={m} active={m === l.mode} action={() => l.filter(m)} />
              ))}
            </View>
            {!!point && (
              <>
                <Link
                  label={
                    planning
                      ? 'Planning…'
                      : 'Explore ' +
                        l.targets.length +
                        ' nearby section' +
                        (l.targets.length === 1 ? '' : 's')
                  }
                  active
                  action={() => plan(l.targets)}
                  disabled={planning}
                />
                <Link label="Route to nearest" action={() => plan([point])} disabled={planning} />
                <Text style={ui.detail}>
                  {avoid ? 'Avoiding tolls' : 'Tolls allowed'} · Routes target unvisited sections. Access and
                  coverage may vary.
                </Text>
              </>
            )}
          </>
        )}
        <Text style={[ui.detail, { fontSize: 12 }]}>
          Suburbs © Australian Bureau of Statistics 2021 · Roads © OpenStreetMap contributors. Counts use
          indexed section midpoints.
        </Text>
      </ScrollView>
    </View>
  );
}
