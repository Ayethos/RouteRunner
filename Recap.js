import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, Text, Pressable, Image, Alert } from 'react-native';
import MapLibreGL from '@maplibre/maplibre-react-native';
import Svg, { Polyline, Path } from 'react-native-svg';
import * as Location from 'expo-location';
import { ink, ui } from './Design';
import { Button } from './GroupTools';
import { partialLines, exportZones } from './rideInsights';
import { publicLines } from './privacyGeometry';
import { summary, awards } from './riderStats';

function Graph({ values, label, color, format }) {
  const valid = values.filter(Number.isFinite);
  if (valid.length < 2) return null;
  const min = Math.min(...valid),
    max = Math.max(...valid);
  const step = Math.max(1, Math.floor(values.length / 280));
  let d = '',
    move = true;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) {
      move = true;
      return;
    }
    if (i % step && i !== values.length - 1) return;
    d +=
      (move ? 'M' : 'L') +
      ((i * 300) / (values.length - 1)).toFixed(1) +
      ' ' +
      (62 - (54 * (v - min)) / Math.max(max - min, 1)).toFixed(1);
    move = false;
  });
  return (
    <View style={{ gap: 5 }}>
      <Text style={ui.detail}>
        {label} · {format(min)} – {format(max)}
      </Text>
      <Svg width="100%" height={70} viewBox="0 0 300 70" preserveAspectRatio="none">
        <Path d={d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
export function Insights({ ride, formatSpeed, clock, zones, rides, owner }) {
  const data = ride.telemetry;
  const [names, set] = useState(null);
  const [busy, lock] = useState(false);
  const earned = useMemo(() => {
    if (ride.owner !== owner) return [];
    const earlier = rides.filter((r) => r.owner === owner && r.startedAt < ride.startedAt);
    const before = awards(summary(earlier, owner, false), ride.xpStart ?? 0);
    return awards(summary([...earlier, ride], owner, false), ride.xpEnd ?? 0).filter(
      ([, , n, t], i) => n >= t && before[i][2] < t,
    );
  }, [ride, rides, owner]);
  const places = async () => {
    const safe = publicLines(exportZones(zones, ride.line), [ride.line || []]).flat();
    if (!safe.length) return set([]);
    lock(true);
    const seen = new Set(),
      results = new Set();
    try {
      for (let i = 0; i < 8; i++) {
        const [longitude, latitude] = safe[Math.round(((safe.length - 1) * i) / 7)];
        const key = longitude.toFixed(2) + ',' + latitude.toFixed(2);
        if (seen.has(key)) continue;
        seen.add(key);
        const [place] = await Location.reverseGeocodeAsync({ longitude, latitude });
        const label = place?.district || place?.subregion || place?.city;
        if (label) results.add(label);
      }
      set([...results]);
    } catch {
      if (results.size) set([...results]);
      else Alert.alert('Places unavailable', 'Check location access and your connection.');
    } finally {
      lock(false);
    }
  };
  return (
    <>
      {earned.length > 0 && (
        <View style={ui.card}>
          <Text style={ui.title}>Achievements earned</Text>
          {earned.map(([label, detail]) => (
            <Text key={label} style={{ color: ink.live }}>
              {label} · {detail}
            </Text>
          ))}
        </View>
      )}
      {data?.series?.length > 1 && (
        <View style={ui.card}>
          <Text style={ui.title}>Ride breakdown</Text>
          {data.moving + data.stopped > 0 && (
            <>
              <Text style={ui.detail}>
                Moving {clock(Math.round(data.moving))} · Stopped {clock(Math.round(data.stopped))}
              </Text>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: ink.line, overflow: 'hidden' }}>
                <View
                  style={{
                    height: 6,
                    width: (100 * data.moving) / (data.moving + data.stopped) + '%',
                    backgroundColor: ink.live,
                  }}
                />
              </View>
              <Text style={{ color: ink.muted, fontSize: 12 }}>
                Based on recorded GPS intervals. Gaps are excluded.
              </Text>
            </>
          )}
          <Graph
            values={data.series.map((v) => v[1])}
            label="Speed"
            format={formatSpeed}
            color={ink.navigation}
          />
          <Graph
            values={data.series.map((v) => v[2])}
            label="Elevation"
            format={(x) => x + ' m'}
            color={ink.primary}
          />
        </View>
      )}
      {zones && ride.line?.length > 1 && (
        <View style={ui.card}>
          <Text style={ui.title}>Places visited</Text>
          {names ? (
            <Text style={ui.detail}>
              {names.join(' · ') || 'No places identified outside protected areas.'}
            </Text>
          ) : (
            <Button
              label={busy ? 'Finding suburbs…' : 'Look up suburbs'}
              disabled={busy}
              onPress={() =>
                Alert.alert(
                  'Look up places?',
                  'Your device’s location service will look up up to eight points outside your privacy zones and the first and last 250 m. Results are approximate.',
                  [{ text: 'Cancel' }, { text: 'Look up', onPress: places }],
                )
              }
            />
          )}
        </View>
      )}
    </>
  );
}
const collection = (lines) => ({
  type: 'FeatureCollection',
  features: lines.map((coordinates) => ({
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates },
  })),
});
export function Playback({ lines, ride, mapStyle, onReplay }) {
  const [playing, play] = useState(false),
    [progress, seek] = useState(1),
    [failed, fail] = useState(false);
  const started = useRef(0);
  const camera = useMemo(() => {
    let w = 180,
      e = -180,
      n = -90,
      s = 90;
    for (const line of lines)
      for (const [x, y] of line) {
        w = Math.min(x, w);
        e = Math.max(x, e);
        n = Math.max(y, n);
        s = Math.min(y, s);
      }
    return {
      bounds: { ne: [e + 0.0005, n + 0.0005], sw: [w - 0.0005, s - 0.0005] },
      padding: { paddingTop: 24, paddingBottom: 24, paddingLeft: 24, paddingRight: 24 },
      animationDuration: 0,
    };
  }, [lines]);
  const reduced = useMemo(() => {
    const stride = Math.ceil(lines.reduce((n, l) => n + l.length, 0) / 1600);
    return lines.map((l) => l.filter((_, i) => i % stride === 0 || i === l.length - 1));
  }, [lines]);
  const base = useMemo(() => collection(lines), [lines]);
  const roads = useMemo(
    () => collection((ride.unlockLines || []).filter((l) => l?.length > 1 && Array.isArray(l[0]))),
    [ride.unlockLines],
  );
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const v = Math.min(1, (Date.now() - started.current) / 10000);
      seek(v);
      if (v >= 1) play(false);
    }, 80);
    return () => clearInterval(timer);
  }, [playing]);
  const played = partialLines(reduced, progress);
  const last = played.at(-1)?.at(-1);
  return (
    <>
      {!failed && (
        <View style={{ height: 260, borderRadius: 16, overflow: 'hidden' }}>
          <MapLibreGL.MapView
            style={{ flex: 1 }}
            mapStyle={mapStyle}
            onDidFailLoadingMap={() => fail(true)}
            rotateEnabled={false}
            pitchEnabled={false}
          >
            <MapLibreGL.Camera defaultSettings={camera} />
            <MapLibreGL.ShapeSource id="rec-base" shape={base}>
              <MapLibreGL.LineLayer id="rec-outline" style={{ lineColor: '#202024', lineWidth: 7 }} />
            </MapLibreGL.ShapeSource>
            <MapLibreGL.ShapeSource id="rec-progress" shape={collection(played)}>
              <MapLibreGL.LineLayer
                id="rec-lit"
                style={{ lineColor: ink.primary, lineWidth: 4, lineCap: 'round' }}
              />
            </MapLibreGL.ShapeSource>
            {progress === 1 && roads.features.length > 0 && (
              <MapLibreGL.ShapeSource id="rec-new" shape={roads}>
                <MapLibreGL.LineLayer id="rec-new-roads" style={{ lineColor: ink.live, lineWidth: 4 }} />
              </MapLibreGL.ShapeSource>
            )}
            {last && progress < 1 && (
              <MapLibreGL.PointAnnotation id="playhead" coordinate={last}>
                <View
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    backgroundColor: ink.navigation,
                    borderWidth: 3,
                    borderColor: 'white',
                  }}
                />
              </MapLibreGL.PointAnnotation>
            )}
          </MapLibreGL.MapView>
        </View>
      )}
      {roads.features.length > 0 && progress === 1 && !failed && (
        <Text style={{ color: ink.live }}>● Newly unlocked roads</Text>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {!failed && (
          <View style={{ flex: 1 }}>
            <Button
              label={playing ? 'Pause' : progress === 1 ? '▶ Replay' : 'Resume'}
              onPress={() => {
                if (playing) return play(false);
                const v = progress === 1 ? 0 : progress;
                seek(v);
                started.current = Date.now() - 10000 * v;
                play(true);
              }}
            />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Button label="View map" onPress={onReplay} />
        </View>
      </View>
    </>
  );
}
