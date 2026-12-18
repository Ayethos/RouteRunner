import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Alert,
  Modal,
  SafeAreaView,
  AccessibilityInfo,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ink, ui, Reveal, feedback } from './Design';
import { challenges } from './experienceData';
import { progression, rideRewards, summary } from './riderStats';
import { Composer } from './Activity';

const defaults = { areas: [], stars: [], colour: '#ff0a87', pause: false, power: false };
export function useExperience(owner) {
  const key = 'experience:v1:' + owner;
  const [state, set] = useState(null),
    ref = useRef(null),
    queue = useRef(Promise.resolve());
  useEffect(() => {
    let alive = true;
    ref.current = null;
    AsyncStorage.getItem(key)
      .then((raw) => {
        if (alive) {
          ref.current = { ...defaults, ...JSON.parse(raw || '{}'), key };
          set(ref.current);
        }
      })
      .catch(() => {
        if (alive) Alert.alert('Could not load ride preferences');
      });
    return () => {
      alive = false;
    };
  }, [key]);
  function save(changes) {
    if (ref.current?.key !== key) return;
    const value = { ...ref.current, ...changes };
    ref.current = value;
    set(value);
    queue.current = queue.current
      .then(() => AsyncStorage.setItem(key, JSON.stringify(value)))
      .catch(() => Alert.alert('Preferences not saved', 'Check device storage.'));
  }
  const prefs = state?.key === key ? state : defaults;
  function progress(a) {
    const previous = prefs.areas.find((r) => r.id === a.id);
    if (previous?.count === a.count && previous?.total === a.total) return;
    const completed = a.count === a.total;
    const row = { ...a, completed: completed ? previous?.completed || Date.now() : null };
    save({ areas: [row, ...prefs.areas.filter((r) => r.id !== a.id)] });
    if (completed && !previous?.completed) feedback(true);
  }
  function star(place) {
    const found = prefs.stars.some((p) => p.label === place.label);
    save({
      stars: found
        ? prefs.stars.filter((p) => p.label !== place.label)
        : [place, ...prefs.stars].slice(0, 50),
    });
  }
  return { prefs, save, progress, star };
}
// Store earned IDs, never an incrementing balance. Rerenders, restored trails
// and multiple devices all produce the same total for the same set of IDs.
export function useProgression({owner, rides, legacy, roads, prefs, friendCount, save, ready, request}) {
  const stats = useMemo(()=>summary(rides,owner,legacy),[rides,owner,legacy]);
  const progress = useMemo(()=>progression(stats,roads,prefs.badges,friendCount),[stats,roads,prefs.badges,friendCount]);
  const current = useRef(null);
  current.current = {save,request,ids:progress.ids};
  const key = progress.ids.join(',');
  const loaded = ready && Boolean(prefs.key);
  useEffect(()=>{
    if (loaded && key !== (prefs.badges || []).join(',')) current.current.save({badges:current.current.ids});
  },[loaded,key,prefs.badges]);
  const online = Boolean(request);
  useEffect(()=>{
    if (!loaded || !online) return;
    let alive=true, timer, delay=15000;
    async function sync() {
      try {
        const ids=await current.current.request('extras:achievements',{ids:current.current.ids});
        if (!alive || !Array.isArray(ids)) return;
        const merged=[...new Set([...current.current.ids,...ids])].sort((a,b)=>a-b);
        if (merged.length>current.current.ids.length) current.current.save({badges:merged});
      } catch {
        if (alive) {
          timer=setTimeout(sync,delay);
          delay=Math.min(300000,delay*2);
        }
      }
    }
    sync();
    return ()=>{alive=false;clearTimeout(timer)};
  },[owner,loaded,online,key]);
  return progress;
}

export function Extras({ prefs, save, riding }) {
  return (
    <View style={ui.card}>
      <Text style={ui.title}>Unlocked roads</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {Object.entries({
          Pink: '#ff0a87',
          Cyan: '#00c8ff',
          Mint: '#00dd99',
          Gold: '#ffac16',
          Violet: '#995cff',
        }).map(([name, colour]) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ selected: prefs.colour === colour }}
            onPress={() => save({ colour })}
            style={{
              backgroundColor: colour,
              borderRadius: 23,
              width: 44,
              height: 44,
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Text style={{ fontWeight: '900', fontSize: 19 }}>{prefs.colour === colour ? '✓' : ''}</Text>
          </Pressable>
        ))}
      </View>
      {['pause', 'power'].map((k) => (
        <Pressable
          key={k}
          accessibilityRole="switch"
          accessibilityState={{ checked: prefs[k], disabled: riding }}
          disabled={riding}
          onPress={() => save({ [k]: !prefs[k] })}
          style={{ gap: 4, paddingVertical: 6 }}
        >
          <Text style={ui.title}>
            {k === 'pause' ? 'Auto-pause' : 'Battery saver'} · {prefs[k] ? 'On' : 'Off'}
          </Text>
          <Text style={ui.detail}>
            {k === 'pause'
              ? 'Pause the ride timer after 90 seconds of confirmed stillness. GPS and navigation stay on.'
              : 'Reduce GPS sampling on solo rides and allow screen lock. Background recording needs iOS location permission. Fewer samples can reduce accuracy.'}
          </Text>
        </Pressable>
      ))}
      {riding && <Text style={ui.detail}>Finish recording to change these settings.</Text>}
    </View>
  );
}
export function Favourites({ prefs, star, go }) {
  return prefs.stars.length ? (
    <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
      {prefs.stars.map((p) => (
        <Pressable
          key={p.label}
          accessibilityHint="Hold to remove favourite"
          onLongPress={() => star(p)}
          onPress={() => go(p)}
          style={ui.action}
        >
          <Text style={ui.label} numberOfLines={1}>
            ★ {p.title || p.label.split(',')[0]}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  ) : null;
}
export function ChallengesButton({ rides, owner, legacy, ...other }) {
  const [open, show] = useState(false);
  return (
    <>
      <Pressable style={ui.action} onPress={() => show(true)}>
        <Text style={[ui.label, { color: ink.navigation }]}>Weekly & lifetime challenges ›</Text>
      </Pressable>
      {open && (
        <Modal onRequestClose={() => show(false)} animationType="slide">
          <SafeAreaView style={{ flex: 1, backgroundColor: ink.canvas }}>
            <Pressable style={ui.action} onPress={() => show(false)}>
              <Text style={ui.label}>‹ Back to achievements</Text>
            </Pressable>
            <ScrollView automaticallyAdjustKeyboardInsets contentContainerStyle={ui.list}>
              <ChallengeList {...other} rides={summary(rides, owner, legacy).history} />
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}
export function ChallengeList({ rides, areas, xp, request }) {
  const [expanded, show] = useState(true);
  return (
    <View style={ui.card}>
      <Pressable accessibilityRole="button" onPress={() => show(!expanded)}>
        <Text style={ui.title}>Riding challenges {expanded ? '−' : '+'}</Text>
      </Pressable>
      {challenges(rides, areas, xp)
        .slice(0, expanded ? 8 : 2)
        .map(([name, n, goal]) => (
          <View key={name} style={{ gap: 5 }}>
            <Text style={ui.detail}>
              {n >= goal ? '★ ' : ''}
              {name} · {Math.min(n, goal)}/{goal}
            </Text>
            <View style={{ height: 5, borderRadius: 4, backgroundColor: ink.line }}>
              <View
                style={{
                  height: 5,
                  borderRadius: 4,
                  width: Math.min(100, (100 * n) / goal) + '%',
                  backgroundColor: n >= goal ? ink.live : ink.primary,
                }}
              />
            </View>
          </View>
        ))}
      {expanded && (
        <>
          <Text style={ui.detail}>
            Weeks start Monday. Use Home or Work for commute credit. Suburbs count when scanned in Explore.
          </Text>
          {areas.map((a) => (
            <View key={a.id}>
              <Text style={ui.label}>
                {a.name} · {Math.floor((100 * a.count) / a.total)}%
              </Text>
              {a.completed && request && (
                <Composer
                  request={request}
                  initial={'Completed ' + a.name + ' · ' + a.total + ' road sections'}
                />
              )}
            </View>
          ))}
        </>
      )}
    </View>
  );
}
function Counter({ value }) {
  const [n, set] = useState(value);
  useEffect(() => {
    let alive = true,
      t;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (reduce || !alive) return;
        let start = Date.now();
        t = setInterval(() => {
          const k = Math.min(1, (Date.now() - start) / 850);
          set(Math.round(value * (1 - (1 - k) ** 3)));
          if (k === 1) clearInterval(t);
        }, 32);
      })
      .catch(() => {});
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [value]);
  return <Text style={{ fontSize: 26, color: ink.primary, fontWeight: '900' }}>+{n} XP</Text>;
}
export function useRideRewards(ride, rides, owner, legacy, rankOf) {
  return useMemo(() => {
    const before = rides.filter((r) => (r.startedAt ?? r.date) < (ride.startedAt ?? ride.date));
    const prior = summary(before, owner, legacy),
      after = summary([ride, ...before], owner, legacy);
    const reward = rideRewards(ride, prior, after);
    const {start,end,roads,bonus} = reward;
    const earned = reward.earned.map(([title,,,,xp])=>title+' · +'+xp+' XP');
    const records = [
      ['metres', 'Longest distance', ride.meters],
      ['seconds', 'Longest ride', ride.seconds],
      ['unlocks', 'Most new sections', ride.unlockCount],
    ]
      .filter(([k, , n]) => prior.records[k] && n > prior.records[k].number)
      .map(([, label]) => label);
    if (Number.isFinite(ride.roadsStart ?? ride.xpStart) && end > start && rankOf(end).level > rankOf(start).level)
      earned.unshift('Rank up · ' + rankOf(end).name);
    return { earned, records, start, end, roads, bonus };
  }, [ride, rides, owner, legacy, rankOf]);
}

export function Rewards({ info, ride, request, next, areas }) {
  const { earned, records, start, end, roads, bonus } = info;
  const highlights = [...earned, ...records];
  const a = areas[0];
  return (
    <View style={ui.card}>
      {Number.isFinite(start) && end > start && (
        <>
          <Counter value={end - start} />
          <Text style={ui.detail}>
            {roads.toLocaleString()} road XP{bonus>0 ? ' · '+bonus.toLocaleString()+' achievement XP' : ''}
          </Text>
        </>
      )}
      {highlights.map((label) => (
        <Reveal key={label}>
          <Text style={{ color: ink.live, fontWeight: '700' }}>★ {label}</Text>
        </Reveal>
      ))}
      {ride.autoPausedMs > 0 && (
        <Text style={ui.detail}>Auto-paused for {Math.round((ride.autoPausedMs / 60000) * 10) / 10} min</Text>
      )}
      {request && (
        <Composer
          request={request}
          initial={['Ride complete · ' + ((ride.meters || 0) / 1000).toFixed(1) + ' km', ...highlights].join(
            ' · ',
          )}
        />
      )}
      {a && (
        <Text style={ui.detail}>
          {a.count === a.total
            ? '★ ' + a.name + ' complete'
            : a.name + ' · ' + (a.total - a.count) + ' sections left'}
        </Text>
      )}
      <Pressable style={ui.action} onPress={next}>
        <Text style={ui.label}>Find my next unexplored road ›</Text>
      </Pressable>
    </View>
  );
}
