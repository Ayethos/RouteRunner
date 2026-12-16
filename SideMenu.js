import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { BlurView } from 'expo-blur';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ink, feedback } from './Design';
import { expo as app } from './app.json';
import { sections, nextRide, awardKeys } from './drawerData';
import { summary, awards } from './riderStats';

const cyan = '#49DCF6',
  pink = ink.primary;
const icons = {
  explore: 'M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0 M16.6 7.4l-3 6.2-6.2 3 3-6.2Z',
  routes: 'M2 6l6-3 8 3 6-3v15l-6 3-8-3-6 3z M8 3v15 M16 6v15',
  rides: 'M2 11a9.5 9.5 0 1 1 2.5 7.5 M2 6v5h5 M12 6.5V12l4 2.5',
  friends:
    'M14 8a3.7 3.7 0 1 1-7.4 0a3.7 3.7 0 1 1 7.4 0 M2 20v-1.5c0-5.5 16.5-5.5 16.5 0V20Z M17 4.6c4 1 4 6 0 7 M19 15q3 1 3 4.5',
  groups:
    'M21.7 11.4c0 4.6-4.3 8.2-9.8 8.2a12 12 0 0 1-4.3-.8L2 21l1.8-5C-1 9.6 4.2 3.2 12 3.2c5.4 0 9.7 3.6 9.7 8.2Z M7.5 11.5h.2 M12 11.5h.2 M16.5 11.5h.2',
  garage:
    'M8 16a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0 M23 16a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0 M19.5 16L15 5.5h-3 M16.5 9H12L9 11H6L2 9 M4.5 16l3-5 3.5 5h2l3.5-7 M17 7h2',
  awards:
    'M6.5 3h11v5c0 4-2.5 7-5.5 7S6.5 12 6.5 8Z M6 5H2v1c0 4 2 6 6 6 M18 5h4v1c0 4-2 6-6 6 M12 15v4 M8 21h8 M10 19h4',
  privacy: 'M12 2L3.5 5v5c0 6 4 10 8.5 12 4.5-2 8.5-6 8.5-12V5Z M8.4 11.6l2.4 2.4 4.9-5',
  settings:
    'M9.5 2h5l.6 2.6 1.9 1 2.6-.7 2.3 4.2-2 2v2l2 1.9-2.4 4.1-2.5-.7-1.9 1-.6 2.6h-5l-.6-2.6-1.9-1-2.5.7L2 15l2-2v-2L2 9l2.5-4.1 2.5.7 1.9-1Z M15.6 12a3.6 3.6 0 1 1-7.2 0a3.6 3.6 0 1 1 7.2 0',
  account: 'M16.4 7.4a4.4 4.4 0 1 1-8.8 0a4.4 4.4 0 1 1 8.8 0 M3 21v-1c0-7.5 18-7.5 18 0v1Z',
};
export function useAwardBadge(account, rides, legacy, xp, ready, reading) {
  const key = account ? 'drawer:awards:' + account : null;
  const [seen, setSeen] = useState(null);
  const earned = useMemo(
    () => (key && ready ? awardKeys(awards(summary(rides, account, legacy), xp)) : null),
    [key, ready, rides, legacy, xp],
  );
  useEffect(() => {
    if (!key) return;
    let alive = true;
    AsyncStorage.getItem(key)
      .then((raw) => {
        const saved = raw ? JSON.parse(raw) : null;
        if (alive) setSeen({ key, names: Array.isArray(saved) ? saved : null });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  const unseen = earned && seen?.key === key ? earned.filter((name) => !seen.names?.includes(name)) : [];
  useEffect(() => {
    if (!earned || seen?.key !== key || (seen.names && (!reading || !unseen.length))) return;
    const names = [...new Set([...(seen.names || []), ...earned])];
    setSeen({ key, names });
    AsyncStorage.setItem(key, JSON.stringify(names)).catch(() => {});
  }, [key, seen, earned, reading, unseen.length]);
  return seen?.names ? unseen.length : 0;
}

function RideShortcut({ rooms, request, open }) {
  const [now, clock] = useState(Date.now);
  const [snapshot, set] = useState(null);
  const [id, room] = nextRide(rooms, now) || [];
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!room?.live || AppState.currentState !== 'active') return;
    let alive = true;
    const start = Date.now();
    request('room:dashboard', { room: id })
      .then((result) => {
        if (!alive) return;
        const count = result.attendance?.filter(
          (r) => r.active && r.status === 'riding' && (r.ttl == null || r.ttl * 1000 > Date.now() - start),
        ).length;
        set({ id, count, time: start });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id, room?.live, now, request]);
  if (!room) return null;
  const count = snapshot?.id === id && now - snapshot.time < 15000 ? snapshot.count : 0;
  const detail = room.live
    ? count
      ? count + (count === 1 ? ' rider live' : ' riders live')
      : 'Ride in progress'
    : new Date(room.departure).toLocaleString([], {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => open('ride', { id, name: room.name, openRide: true })}
      style={({ pressed }) => [s.ride, pressed && s.pressed]}
    >
      <View style={[s.dot, { backgroundColor: room.live ? ink.live : cyan }]} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={s.rideTitle}>
          {room.name}
        </Text>
        <Text style={s.detail}>{detail}</Text>
      </View>
      <Svg width={16} height={20}>
        <Path d="M5 4l6 6-6 6" fill="none" stroke={ink.text} strokeWidth={2} strokeLinecap="round" />
      </Svg>
    </Pressable>
  );
}

export default function SideMenu({ profile, rank, avatar, signedIn, counts, rooms, request, open, close }) {
  const { width, height } = useWindowDimensions();
  const size = Math.min(358, Math.round(width * 0.82));
  const slide = useRef(new Animated.Value(0)).current;
  const fill = useRef(new Animated.Value(0)).current;
  const reduced = useRef(true);
  const closing = useRef(false);
  const dismiss = useRef(close);
  dismiss.current = close;
  useEffect(() => {
    let alive = true;
    const reveal = (skip) => {
      if (!alive) return;
      reduced.current = skip;
      if (skip) {
        slide.setValue(1);
        fill.setValue(1);
        return;
      }
      Animated.parallel([
        Animated.timing(slide, { toValue: 1, duration: 205, useNativeDriver: true }),
        Animated.timing(fill, { toValue: 1, duration: 440, useNativeDriver: true }),
      ]).start();
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then(reveal)
      .catch(() => reveal(true));
    return () => {
      alive = false;
      slide.stopAnimation();
      fill.stopAnimation();
    };
  }, [slide, fill]);
  const swipe = useMemo(() => {
    const hide = () => {
      if (closing.current) return;
      closing.current = true;
      if (reduced.current) return dismiss.current();
      Animated.timing(slide, { toValue: 0, duration: 155, useNativeDriver: true }).start(({ finished }) => {
        if (finished) dismiss.current();
      });
    };
    return {
      hide,
      pan: PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          g.numberActiveTouches === 1 && g.dx < -12 && -g.dx > 2 * Math.abs(g.dy),
        onPanResponderRelease: (_, g) => {
          if (-g.dx > 2 * Math.abs(g.dy) && (g.dx < -58 || (g.dx < -28 && g.vx < -0.5))) hide();
        },
      }),
    };
  }, [slide]);
  const choose = (page, room) => {
    if (!closing.current) {
      feedback();
      open(page, room);
    }
  };
  return (
    <View style={{ flex: 1 }} onAccessibilityEscape={swipe.hide}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: slide }]}>
        {Platform.OS === 'ios' && <BlurView intensity={14} tint="dark" style={StyleSheet.absoluteFill} />}
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: '#0006' }]}
          accessibilityRole="button"
          accessibilityLabel="Close side menu"
          onPress={swipe.hide}
        />
      </Animated.View>
      <Animated.View
        {...swipe.pan.panHandlers}
        style={[
          s.drawer,
          {
            width: size,
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-size, 0] }) }],
          },
        ]}
      >
        <SafeAreaView style={{ flex: 1 }}>
          <ScrollView
            contentContainerStyle={[s.content, { paddingHorizontal: size < 290 ? 15 : 21 }]}
            showsVerticalScrollIndicator={false}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                (signedIn ? 'Open profile' : 'View ranks') + ', ' + rank.name + ', ' + rank.xp + ' XP'
              }
              onPress={() => choose(signedIn ? 'profile' : 'ranks')}
              style={({ pressed }) => [s.header, pressed && s.pressed]}
            >
              {avatar}
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={s.name}>
                  {signedIn ? profile?.name?.trim() || 'Rider' : 'Guest'}
                </Text>
                <Text numberOfLines={2} style={s.detail}>
                  {rank.name}
                </Text>
              </View>
              <View style={s.shield}>
                <Svg style={StyleSheet.absoluteFill} width={40} height={44} viewBox="0 0 40 44">
                  <Path
                    d="M20 2L37 8V19Q37 33 20 42Q3 33 3 19V8Z"
                    stroke={pink}
                    strokeWidth={2.3}
                    fill="none"
                  />
                </Svg>
                <Text style={s.level}>{rank.level}</Text>
              </View>
            </Pressable>
            <View style={s.progress}>
              <Text style={s.xp}>{rank.xp.toLocaleString()} XP</Text>
              <View style={s.track}>
                <View style={{ width: Math.round(100 * rank.progress) + '%', height: 6 }}>
                  <Animated.View
                    style={[
                      s.fill,
                      {
                        transform: [
                          { translateX: fill.interpolate({ inputRange: [0, 1], outputRange: [-size, 0] }) },
                        ],
                      },
                    ]}
                  />
                </View>
              </View>
              <Text style={s.xp}>{rank.next ? rank.next.xp.toLocaleString() + ' XP' : 'Max rank'}</Text>
            </View>
            {signedIn && <RideShortcut rooms={rooms} request={request} open={choose} />}
            {sections.map(([title, rows], idx) => (
              <View key={idx} style={[idx > 0 && s.section, idx === 3 && { marginTop: 'auto' }]}>
                {title && (
                  <Text accessibilityRole="header" style={s.heading}>
                    {title.toUpperCase()}
                  </Text>
                )}
                {rows.map(([key, label]) => {
                  const count = counts[key] || 0;
                  const accent = key === 'explore';
                  return (
                    <Pressable
                      accessibilityRole="button"
                      key={key}
                      accessibilityLabel={label + (count ? ', ' + count + ' new' : '')}
                      onPress={() => choose(key)}
                      style={({ pressed }) => [
                        s.row,
                        { minHeight: height > 850 ? 50 : 44 },
                        pressed && s.pressed,
                      ]}
                    >
                      <Svg width={24} height={24} viewBox="0 0 24 24">
                        <Path
                          d={icons[key]}
                          stroke={accent ? pink : cyan}
                          strokeWidth={1.75}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          fill="none"
                        />
                      </Svg>
                      <Text style={[s.label, accent && { color: pink }]}>{label}</Text>
                      {count > 0 && (
                        <View style={s.badge}>
                          <Text style={s.count}>{count > 99 ? '99+' : count}</Text>
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <View style={s.footer}>
              <Text style={s.wordmark}>JOYRYDE</Text>
              <Text style={s.detail}>
                v{app.version}
                {app.ios?.buildNumber ? ' (' + app.ios.buildNumber + ')' : ''}
              </Text>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Animated.View>
    </View>
  );
}
const s = StyleSheet.create({
  drawer: {
    flex: 1,
    backgroundColor: '#111216',
    borderTopRightRadius: 26,
    borderBottomRightRadius: 26,
    overflow: 'hidden',
    borderRightWidth: 1,
    borderColor: '#292B31',
  },
  content: { flexGrow: 1, paddingTop: 14, paddingBottom: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  name: { color: ink.text, fontSize: 21, fontWeight: '700', letterSpacing: -0.5, marginBottom: 3 },
  detail: { color: ink.muted, fontSize: 13 },
  shield: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  level: { color: ink.text, fontWeight: '800', fontSize: 17 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 13, marginBottom: 15 },
  xp: { color: '#E1E1E7', fontSize: 12, fontVariant: ['tabular-nums'] },
  track: { flex: 1, overflow: 'hidden', height: 6, borderRadius: 4, backgroundColor: '#393A43' },
  fill: { height: 6, borderRadius: 4, backgroundColor: pink },
  ride: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#11232D',
    borderColor: '#216379',
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 15,
    marginBottom: 9,
  },
  rideTitle: { color: ink.text, fontWeight: '600', fontSize: 15, marginBottom: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  section: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#45464F', paddingTop: 9 },
  heading: { fontSize: 11, color: '#A8ABB5', letterSpacing: 2, fontWeight: '700', marginBottom: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 12,
  },
  label: { color: ink.text, fontWeight: '600', fontSize: 17, flex: 1, letterSpacing: -0.2 },
  badge: {
    backgroundColor: cyan,
    paddingHorizontal: 8,
    minWidth: 24,
    minHeight: 21,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  },
  count: { fontSize: 13, color: '#09151B', fontWeight: '800' },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 18,
    gap: 4,
    flexWrap: 'wrap',
  },
  wordmark: { color: ink.text, fontWeight: '900', fontSize: 19, letterSpacing: -0.6, fontStyle: 'italic' },
  pressed: { opacity: 0.62, backgroundColor: '#FFFFFF0C' },
});
