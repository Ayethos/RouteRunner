import {Bike,InsightsPanel} from './ProfileHighlights';
import {pickImage} from './GroupTools';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  InteractionManager,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MapLibreGL from '@maplibre/maplibre-react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { ink, ui, feedback, StateCard, useNestedBack } from './Design';
import { summary, monthDate, heatData } from './riderStats';
import { hidden } from './privacyGeometry';

const km = (metres) => (metres / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' km';
const duration = (seconds) => {
  const mins = Math.floor(seconds / 60);
  return mins >= 60
    ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' m'
    : mins
      ? mins + ' min'
      : Math.floor(seconds) + ' s';
};
const shortDate = (date) =>
  date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function useRiderShelf(accountId) {
  const key = 'rider-dashboard:v1:' + accountId;
  const [data, setData] = useState(null);
  const [attempt, retry] = useState(0);
  const [error, failed] = useState(false);
  const [busy, saving] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    failed(false);
    AsyncStorage.getItem(key)
      .then((raw) => {
        const saved = raw == null ? { stars: [], bikes: [], legacy: false } : JSON.parse(raw);
        if (
          typeof saved.legacy !== 'boolean' ||
          !Array.isArray(saved.stars) ||
          !Array.isArray(saved.bikes) ||
          !saved.bikes.every(
            (b) =>
              typeof b?.model === 'string' &&
              typeof b.id === 'string' &&
              typeof b.year === 'string' &&
              typeof b.name === 'string',
          )
        )
          throw Error();
        if (alive) setData(saved);
      })
      .catch(() => {
        if (alive) failed(true);
      });
    return () => {
      alive = false;
    };
  }, [key, accountId, attempt]);
  const save = async (change) => {
    if (lock.current || !data) return false;
    lock.current = true;
    saving(true);
    try {
      const next = { ...data, ...change };
      await AsyncStorage.setItem(key, JSON.stringify(next));
      setData(next);
      feedback();
      return true;
    } catch {
      Alert.alert('Changes not saved', 'Check device storage and try again.');
      return false;
    } finally {
      lock.current = false;
      saving(false);
    }
  };
  return { data, busy, save, error, reload: () => retry((n) => n + 1) };
}

export function Star({ shelf, route }) {
  const active = shelf.data?.stars.includes(route.id) ?? false;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={(active ? 'Unfavourite ' : 'Favourite ') + route.name}
      style={s.icon}
      disabled={shelf.busy || !shelf.data}
      onPress={() => {
        const ids = shelf.data.stars;
        void shelf.save({ stars: active ? ids.filter((id) => id !== route.id) : [...ids, route.id] });
      }}
    >
      <Svg width={24} height={24} viewBox="0 0 24 24">
        <Path
          d="M12 2L15 8.5L22 9.3L17 14.2L18.2 21.5L12 18L5.8 21.5L7 14.2L2 9.3L9 8.5Z"
          fill={active ? ink.primary : 'none'}
          stroke={active ? ink.primary : ink.muted}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      </Svg>
    </Pressable>
  );
}

function Progress({ rank }) {
  const fraction = Math.max(0, Math.min(1, rank.progress));
  const level = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (!alive) return;
        if (reduced) level.setValue(fraction);
        else Animated.timing(level, { toValue: fraction, duration: 550, useNativeDriver: false }).start();
      })
      .catch(() => {
        if (alive) level.setValue(fraction);
      });
    return () => {
      alive = false;
      level.stopAnimation();
    };
  }, [fraction, level]);
  return (
    <>
      <View style={s.row}>
        <Text style={[ui.title, s.grow, { color: rank.color }]}>{rank.name}</Text>
        <Text style={s.value}>{rank.xp.toLocaleString()} XP</Text>
      </View>
      <View
        style={s.track}
        accessibilityRole="progressbar"
        accessibilityLabel="Rank progress"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(fraction * 100) }}
      >
        <Animated.View
          style={{
            height: 8,
            borderRadius: 4,
            backgroundColor: rank.color,
            width: level.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
          }}
        />
      </View>
      <Text style={ui.detail}>
        {rank.next
          ? (rank.next.xp - rank.xp).toLocaleString() + ' XP to ' + rank.next.name
          : 'Highest rank reached'}
      </Text>
    </>
  );
}

function Month({ stats }) {
  const [offset, setOffset] = useState(0);
  const index = Math.min(offset, stats.periods.length - 1);
  const period = stats.periods[index];
  const month = stats.months.get(period);
  const bars = Array.from({ length: 6 }, (_, i) => stats.months.get(period - 5 + i)?.metres || 0);
  const peak = Math.max(1, ...bars);
  return (
    <View style={ui.card}>
      <View style={s.row}>
        <Text style={[ui.title, s.grow]}>
          {monthDate(period).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </Text>
        {[-1, 1].map((dir) => {
          const disabled = index - dir < 0 || index - dir >= stats.periods.length;
          return (
            <Pressable
              key={dir}
              accessibilityRole="button"
              accessibilityLabel={dir < 0 ? 'Earlier month with rides' : 'Later month'}
              disabled={disabled}
              style={s.icon}
              onPress={() => {
                setOffset(index - dir);
                feedback();
              }}
            >
              <Text style={{ fontSize: 28, color: disabled ? ink.line : ink.navigation }}>
                {dir < 0 ? '‹' : '›'}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.row}>
        {bars.map((m, i) => {
          const date = monthDate(period - 5 + i);
          return (
            <View
              key={i}
              style={{ flex: 1, alignItems: 'center', gap: 5 }}
              accessible
              accessibilityLabel={
                date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) + ' ' + km(m)
              }
            >
              <View style={{ height: 58, justifyContent: 'flex-end', width: '74%' }}>
                <View
                  style={{
                    borderRadius: 5,
                    height: Math.max(3, (58 * m) / peak),
                    backgroundColor: !m ? ink.line : i === 5 ? ink.primary : ink.navigation,
                  }}
                />
              </View>
              <Text style={s.small}>{date.toLocaleDateString(undefined, { month: 'short' })}</Text>
            </View>
          );
        })}
      </View>
      <Text style={ui.detail}>
        {month
          ? km(month.metres) +
            '  ·  ' +
            duration(month.seconds) +
            '  ·  ' +
            month.count +
            (month.count === 1 ? ' ride' : ' rides')
          : 'No rides this month yet.'}
      </Text>
    </View>
  );
}

function Heat({ history, zones, mapStyle }) {
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!zones) return;
    const job = InteractionManager.runAfterInteractions(() =>
      setResult({ history, zones, data: heatData(history, zones, hidden) }),
    );
    return () => job.cancel();
  }, [history, zones]);
  if (!zones) return <StateCard title="Heatmap hidden" detail="Check Settings → Privacy & zones." />;
  if (result?.history !== history || result?.zones !== zones)
    return <StateCard title="Mapping your rides…" loading />;
  if (!result.data)
    return (
      <StateCard
        title="Exploration heatmap"
        detail="Recorded rides outside your privacy zones will appear here."
      />
    );
  if (failed)
    return (
      <StateCard
        title="Map unavailable"
        retry={() => {
          setFailed(false);
          retry((n) => n + 1);
        }}
      />
    );
  return (
    <View style={ui.card}>
      <Text style={ui.title}>Exploration heatmap</Text>
      <View style={{ height: 200, borderRadius: 14, overflow: 'hidden' }} pointerEvents="none">
        <MapLibreGL.MapView
          key={attempt}
          style={s.grow}
          mapStyle={mapStyle}
          onDidFailLoadingMap={() => setFailed(true)}
          scrollEnabled={false}
          rotateEnabled={false}
          zoomEnabled={false}
          pitchEnabled={false}
        >
          <MapLibreGL.Camera
            defaultSettings={{
              bounds: result.data.bounds,
              padding: { paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 20 },
            }}
          />
          <MapLibreGL.ShapeSource id="ride-density" shape={result.data.shape}>
            <MapLibreGL.HeatmapLayer
              id="ride-heat"
              style={{
                heatmapWeight: ['get', 'weight'],
                heatmapRadius: 15,
                heatmapColor: [
                  'interpolate',
                  ['linear'],
                  ['heatmap-density'],
                  0,
                  'rgba(112,220,255,0)',
                  0.1,
                  ink.navigation,
                  0.5,
                  '#B48AFF',
                  1,
                  ink.primary,
                ],
              }}
            />
          </MapLibreGL.ShapeSource>
        </MapLibreGL.MapView>
      </View>
      <View style={s.row}>
        <Text style={s.small}>Less ridden</Text>
        {[ink.navigation, '#B48AFF', ink.primary].map((backgroundColor) => (
          <View key={backgroundColor} style={{ backgroundColor, height: 5, flex: 1, borderRadius: 3 }} />
        ))}
        <Text style={s.small}>More ridden</Text>
      </View>
      <Text style={s.small}>Only you can see this. Privacy zones are hidden.</Text>
    </View>
  );
}

function Collection({ rank }) {
  const [filter, choose] = useState('All');
  const list = rank.list;
  const shown = list.filter(([, , n, goal]) => filter==='All' || (filter==='Earned')===(n>=goal))
    .sort((a,b)=>Number(a[2]>=a[3])-Number(b[2]>=b[3]) || b[2]/b[3]-a[2]/a[3]);
  return (
    <View style={ui.card}>
      <Text style={ui.title}>
        Achievements · {list.filter(([, , v, n]) => v >= n).length} of {list.length}
      </Text>
      <Text style={ui.detail}>{rank.bonus.toLocaleString()} XP earned from achievements</Text>
      <View style={{flexDirection:'row',gap:8}}>
        {['All','Locked','Earned'].map(item=><Pressable key={item} accessibilityRole="button"
          accessibilityState={{selected:filter===item}} onPress={()=>choose(item)}
          style={{flex:1,minHeight:44,borderRadius:12,alignItems:'center',justifyContent:'center',
            backgroundColor:filter===item?ink.navigation:ink.raised}}>
          <Text style={[ui.label,filter===item&&{color:ink.onAccent}]}>{item}</Text>
        </Pressable>)}
      </View>
      {!shown.length && <Text style={ui.detail}>{filter==='Earned'?'Complete your first ride to earn a badge.':'All achievements earned.'}</Text>}
      {shown.map(([name, description, value, goal, reward]) => {
        const earned = value >= goal;
        const colour = earned ? ink.live : ink.muted;
        return (
          <View key={name} style={[s.row, s.divider]}>
            <Svg width={36} height={44} viewBox="0 0 36 44">
              <Path d="M9 23L6 40L18 34L30 40L27 23" fill={ink.raised} stroke={colour} strokeWidth={2} />
              <Circle cx={18} cy={16} r={14} stroke={colour} strokeWidth={2} fill={ink.card} />
              {earned ? (
                <Path d="M11 16L16 21L25 11" stroke={colour} strokeWidth={3} fill="none" />
              ) : (
                <Path
                  d="M14 14V12A4 4 0 0 1 22 12V14M12 14H24V23H12Z"
                  stroke={colour}
                  strokeWidth={1.5}
                  fill="none"
                />
              )}
            </Svg>
            <View style={s.grow}>
              <Text style={s.value}>{name}</Text>
              <Text style={s.small}>{description}</Text>
            </View>
            <View style={{alignItems:'flex-end'}}>
              <Text style={[ui.label,{color:earned?ink.live:ink.navigation}]}>+{reward} XP</Text>
              <Text style={[s.small, { color: colour }]}>{earned ? 'Earned' : value + '/' + goal}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Garage({ shelf, backRef,history }) {
  const [draft, edit] = useState(null);
  const {
    data: { bikes },
    busy,
    save,
  } = shelf;
  const close = () => {
    if (!busy) edit(null);
  };
  useNestedBack(backRef, draft ? close : null);
  const persist = async (next) => {
    if (await save({ bikes: next })) edit(null);
  };
  if (draft) {
    const model = draft.model.trim(),
      year = draft.year.trim();
    const valid =
      model && (!year || (/^[0-9]{4}$/.test(year) && +year >= 1885 && +year <= new Date().getFullYear() + 2));
    return (
      <View style={ui.card}>
        <Text style={ui.title}>{draft.id ? 'Edit motorcycle' : 'Add motorcycle'}</Text>
        <Button label={draft.photo?'Change photo':'Add photo'} onPress={async()=>{try{const photo=await pickImage(true);if(photo)edit(d=>d?{...d,photo}:null)}catch{Alert.alert('Photo unavailable')}}}/>
        {draft.photo&&<Button label="Remove photo" onPress={()=>edit({...draft,photo:null})}/>}
        {Object.entries({ model: 'Make and model', year: 'Year (optional)', name: 'Nickname (optional)' }).map(
          ([key, label]) => (
            <View key={key}>
              <Text style={ui.detail}>{label}</Text>
              <TextInput
                accessibilityLabel={label}
                key={key}
                editable={!busy}
                style={s.input}
                value={draft[key]}
                maxLength={key === 'year' ? 4 : 55}
                keyboardType={key === 'year' ? 'number-pad' : 'default'}
                onChangeText={(value) => edit({ ...draft, [key]: value })}
              />
            </View>
          ),
        )}
        {year.length > 0 && !valid && !!model && <Text style={ui.detail}>Enter a valid four-digit year.</Text>}
        <Button
          primary
          label="Save motorcycle"
          disabled={!valid || busy}
          onPress={() => {
            const bike = { photo:draft.photo,id: draft.id || String(Date.now()), model, year, name: draft.name.trim() };
            void persist(draft.id ? bikes.map((b) => (b.id === draft.id ? bike : b)) : [...bikes, bike]);
          }}
        />
        <Button label="Cancel" disabled={busy} onPress={close} />
        {draft.id && (
          <Button
            label="Remove motorcycle"
            danger
            disabled={busy}
            onPress={() =>
              Alert.alert('Remove motorcycle?', draft.model, [
                { text: 'Cancel' },
                {
                  text: 'Remove',
                  style: 'destructive',
                  onPress: () => persist(bikes.filter((b) => b.id !== draft.id)),
                },
              ])
            }
          />
        )}
      </View>
    );
  }
  return (
    <View style={ui.card}>
      <Text style={ui.title}>Motorcycle garage</Text>
      {bikes.map((bike, i) => (
        <View key={bike.id} style={s.divider}>
          <Pressable accessibilityRole="button" style={[s.row, { minHeight: 48 }]} onPress={() => edit(bike)}>
            <View style={s.grow}>
              {i === 0 && <Text style={[s.small, { color: ink.live }]}>PRIMARY BIKE</Text>}
              <Text style={ui.title}>{bike.name || bike.model}</Text>
              <Text style={ui.detail}>{km(history.filter(r=>r.bikeId===bike.id).reduce((n,r)=>n+(r.meters||0),0))} recorded</Text>
              {bike.name || bike.year ? (
                <Text style={ui.detail}>
                  {[bike.year, bike.name ? bike.model : null].filter(Boolean).join(' ')}
                </Text>
              ) : null}
            </View>
            <Text style={s.link}>Edit</Text>
          </Pressable>
          {i > 0 && (
            <Button
              label="Make primary"
              disabled={busy}
              onPress={() => persist([bike, ...bikes.filter((b) => b !== bike)])}
            />
          )}
        </View>
      ))}
      <Button
        primary
        label="+ Add motorcycle"
        disabled={busy}
        onPress={() => edit({ model: '', year: '', name: '' })}
      />
      <Text style={s.small}>Private to this account on this device.</Text>
    </View>
  );
}

function Button({ primary, danger, label, disabled, onPress }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [ui.action, primary && ui.primary, (disabled || pressed) && { opacity: 0.55 }]}
    >
      <Text style={[ui.label, primary && { color: ink.onAccent }, danger && { color: ink.danger }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export default function RiderDashboard({request, initialTab = 'Stats', onTab,
  shelf,
  owner,
  profile,
  rank,
  rides,
  routes,
  historyStatus,
  retryHistory,
  avatar,
  badge,
  onEdit,
  onRanks,
  onRoute,
  mapStyle,
  zones,
  backRef,
}) {
  const [tab, select] = useState(initialTab);
  const [manage, manageStars] = useState(false);
  const scroll = useRef(null);
  const { data, busy, save } = shelf;
  const stats = useMemo(() => summary(rides, owner, data?.legacy), [rides, owner, data?.legacy]);
  useNestedBack(tab === 'Garage' ? null : backRef, manage ? () => manageStars(false) : null);
  if (shelf.error) return <StateCard title="Couldn’t load profile" retry={shelf.reload} />;
  if (!profile || !data) return <StateCard title="Loading profile…" loading />;
  const favourites = routes.filter((route) => data.stars.includes(route.id));
  const { total, records } = stats;
  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={ui.list}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={ui.card}>
        <View style={s.row}>
          {avatar}
          <Pressable style={s.grow} accessibilityRole="button" onPress={onEdit}>
            <Text style={[ui.heading, { fontSize: 22 }]} numberOfLines={2}>
              {profile.name.trim() || 'Rider'}
            </Text>
            <Text style={s.link}>Edit profile</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="View ranks" onPress={onRanks}>
            {badge}
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="View all ranks"
          onPress={onRanks}
          style={{ gap: 8 }}
        >
          <Progress rank={rank} />
          <Bike bike={data.bikes[0]}/>
        </Pressable>
      </View>
      <View style={s.row} accessibilityRole="tablist">
        {['Stats', 'Awards', 'Garage'].map((item) => (
          <Pressable
            key={item}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === item }}
            style={[s.grow, s.tab, item === tab && { backgroundColor: ink.navigation }]}
            onPress={() => {
              if (item === tab) return;
              feedback();
              manageStars(false);
              select(item);
              onTab?.(item);
              scroll.current?.scrollTo?.({ y: 0, animated: false });
            }}
          >
            <Text style={[ui.label, item === tab && { color: ink.onAccent }]}>{item}</Text>
          </Pressable>
        ))}
      </View>
      {tab === 'Garage' ? (
        <Garage history={stats.history} shelf={shelf} backRef={backRef} />
      ) : historyStatus !== 'ready' ? (
        <StateCard
          title={historyStatus === 'loading' ? 'Loading rides…' : 'Ride history unavailable'}
          loading={historyStatus === 'loading'}
          retry={historyStatus === 'error' ? retryHistory : null}
        />
      ) : (
        <>
          <InsightsPanel stats={stats} rank={rank} shelf={shelf} zones={zones} request={request} collection={tab==='Awards'}/>
          {tab === 'Awards' ? (
            <Collection rank={rank} />
          ) : (
            <>
              <View style={s.grid}>
                {[
                  ['Distance', km(total.metres)],
                  ['Riding time', duration(total.seconds)],
                  ['Rides completed', total.count.toLocaleString()],
                  ['Road sections unlocked', rank.roads.toLocaleString()],
                ].map(([label, value]) => (
                  <View key={label} style={[ui.card, { width: '48.5%', gap: 4 }]}>
                    <Text style={s.metric} adjustsFontSizeToFit numberOfLines={1}>
                      {value}
                    </Text>
                    <Text style={s.small}>{label}</Text>
                  </View>
                ))}
              </View>
              {stats.older > 0 && (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: data.legacy }}
                  style={[s.row, { minHeight: 44 }]}
                  disabled={busy}
                  onPress={() => save({ legacy: !data.legacy })}
                >
                  <Text style={[s.small, s.grow]}>
                    Include {stats.older} older {stats.older === 1 ? 'ride' : 'rides'} without an account on
                    this phone
                  </Text>
                  <Text style={s.link}>{data.legacy ? 'On' : 'Off'}</Text>
                </Pressable>
              )}
              <Month stats={stats} />
              <Heat history={stats.history} zones={zones} mapStyle={mapStyle} />
              <View style={ui.card}>
                <Text style={ui.title}>Personal records</Text>
                {[
                  ['metres', 'Longest distance', km],
                  ['seconds', 'Longest time', duration],
                  ['unlocks', 'Most new sections', String],
                ].map(([key, title, format]) => {
                  const record = records[key];
                  return (
                    <View style={[s.row, s.divider]} key={key}>
                      <View style={s.grow}>
                        <Text style={ui.detail}>{title}</Text>
                        {record && <Text style={s.small}>{shortDate(record.date)}</Text>}
                      </View>
                      <Text style={s.value}>{record ? format(record.number) : '—'}</Text>
                    </View>
                  );
                })}
              </View>
              <View style={ui.card}>
                <View style={s.row}>
                  <Text style={[ui.title, s.grow]}>Favourite routes</Text>
                  {routes.length > 0 && (
                    <Pressable accessibilityRole="button" style={s.icon} onPress={() => manageStars(!manage)}>
                      <Text style={s.link}>{manage ? 'Done' : 'Edit'}</Text>
                    </Pressable>
                  )}
                </View>
                {!manage && !favourites.length && (
                  <Text style={ui.detail}>
                    {routes.length
                      ? 'Tap Edit to star a saved route.'
                      : 'Save a route on the map to add it here.'}
                  </Text>
                )}
                {(manage ? routes : favourites).map((route) => (
                  <View key={route.id} style={[s.row, s.divider]}>
                    <Pressable
                      style={[s.grow, { minHeight: 44, justifyContent: 'center' }]}
                      accessibilityRole="button"
                      onPress={() => onRoute(route)}
                    >
                      <Text numberOfLines={2} style={s.value}>
                        {route.name}
                      </Text>
                    </Pressable>
                    <Star route={route} shelf={shelf} />
                  </View>
                ))}
              </View>
            </>
          )}
          <Text style={s.small}>
            Ride stats use saved history on this device. Earned badges stay unlocked even if you delete a ride.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grow: { flex: 1 },
  icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  link: { color: ink.navigation, fontWeight: '700', fontSize: 15 },
  small: { color: ink.muted, fontSize: 13, lineHeight: 18 },
  value: { color: ink.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  metric: { color: ink.text, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: ink.line, paddingTop: 10 },
  tab: {
    minHeight: 44,
    backgroundColor: ink.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  },
  input: { ...ui.action, color: ink.text, fontSize: 16, marginTop: 5 },
  track: { backgroundColor: ink.line, borderRadius: 4, overflow: 'hidden', height: 8 },
});
