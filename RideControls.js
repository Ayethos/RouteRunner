import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Pressable, Text, View, Alert, PanResponder, Animated, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import * as Speech from 'expo-speech';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ink, ui, feedback } from './Design';
const magnifier = 'M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0M15 15L21 21';
const d = {
  menu: 'M4 6H20 M4 12H16 M4 18H20',
  locate: 'M3 10L21 3L14 21L11 13Z',
  search: magnifier,
  zoomClose: magnifier + ' M7 10H13 M10 7V13',
  zoomWide: magnifier + ' M7 10H13',
  share: 'M12 15V3M7 8l5-5 5 5M5 11H3v10h18V11h-2',
  close: 'M6 6L18 18M6 18L18 6',
  more: 'M5 12h.4M12 12h.4M19 12h.4',
  edit: 'M4 15L16 3l5 5L9 20l-6 1zM14 5l5 5',
  group: 'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0M17 5q6 3 0 6M18 14q4 1 4 6',
  play: 'M6 4L20 12 6 20Z',
};
export function Icon({ name, color = ink.text, size = 22 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d={d[name]}
        stroke={color}
        strokeWidth={name === 'more' ? 3.8 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={['play', 'locate'].includes(name) ? color : 'none'}
      />
    </Svg>
  );
}
export function Tool({ name, label, onPress, active, disabled }) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.icon,
        { opacity: pressed || disabled?.valueOf() ? 0.55 : 1, borderColor: active ? ink.navigation : ink.line },
      ]}
    >
      <Icon name={name} color={active ? ink.navigation : ink.text} />
    </Pressable>
  );
}
const strip = { flexDirection: 'row', gap: 7, alignItems: 'center' };
const copy = { color: ink.text, fontWeight: '700', fontSize: 15 };
function Chip({ label, selected, onPress, disabled }) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={[s.chip, selected && s.active]}
    >
      <Text style={[copy, selected && { color: ink.navigation }]}>{label}</Text>
    </Pressable>
  );
}
const mins = (v) => Math.max(1, Math.round(v / 60));
const arrival = (v) =>
  new Date(Date.now() + v * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export function Preview({
  preview,
  avoid,
  change,
  measure,
  busy,
  share,
  remove,
  edit,
  close,
  fit,
  children,
}) {
  const [small, fold] = useState(false);
  const distance = useMemo(() => measure(preview), [preview.lines, measure]);
  const flick = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 10 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderRelease: (_, g) => fold(g.dy > 0),
      }),
    [],
  );
  const layout = useRef(0);
  return (
    <View
      style={s.sheet}
      onLayout={(e) => {
        const h = Math.round(e.nativeEvent.layout.height);
        if (Math.abs(h - layout.current) > 5) {
          layout.current = h;
          fit(h);
        }
      }}
    >
      <View style={strip}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={small ? 'Expand preview' : 'Collapse preview'}
          style={{ flex: 1, minHeight: 46, justifyContent: 'center' }}
          {...flick.panHandlers}
          onPress={() => fold((v) => !v)}
        >
          <Text numberOfLines={1} style={{ ...copy, fontSize: 18 }}>
            {small ? '⌃' : '⌄'} {preview.name}
          </Text>
          <Text numberOfLines={1} style={ui.detail}>
            {distance}
            {preview.seconds > 0 ? ' · ' + mins(preview.seconds) + ' min · ' + arrival(preview.seconds) : ''}
          </Text>
        </Pressable>
        {share && !small && <Tool name="share" label="Share route" onPress={share} disabled={busy} />}
        {!small && remove && (
          <Tool
            name="more"
            label="Route options"
            disabled={busy}
            onPress={() =>
              Alert.alert('Route options', '', [
                ...(remove ? [{ text: 'Delete route', style: 'destructive', onPress: remove }] : []),
                { text: 'Cancel', style: 'cancel' },
              ])
            }
          />
        )}
        <Tool name="close" label="Close preview" onPress={close} disabled={busy} />
      </View>
      {!small && (
        <>
          {preview.originType === 'fixed' && (
            <Text style={ui.detail} numberOfLines={1}>
              From {preview.originLabel || 'Saved starting point'}
            </Text>
          )}
          <View style={strip}>
            <Chip
              label={(avoid ? '✓ ' : '') + 'Avoid tolls'}
              selected={avoid}
              disabled={busy}
              onPress={() => change(!avoid)}
            />
            {edit && (
              <Pressable
                accessibilityRole="button"
                style={{ marginLeft: 'auto', minHeight: 44, justifyContent: 'center' }}
                disabled={busy}
                onPress={edit}
              >
                <Text style={{ ...copy, color: ink.navigation }}>Change destination</Text>
              </Pressable>
            )}
          </View>
          {children}
        </>
      )}
    </View>
  );
}
export function useGuidance(nav, fix, reroute, owner) {
  const [voice, toggle] = useState(false),
    [lost, flag] = useState(false);
  const key = 'voice:' + owner;
  const said = useRef(null);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key)
      .then((v) => {
        if (active) toggle(v === '1');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [key]);
  useEffect(() => {
    if (!nav || nav.arrived) {
      flag(false);
      return;
    }
    const check = () => flag(!fix.current || Date.now() - fix.current.timestamp > 10000);
    check();
    const timer = setInterval(check, 2000);
    return () => clearInterval(timer);
  }, [nav?.lines, nav?.arrived]);
  useEffect(() => {
    said.current = null;
    return () => {
      Speech.stop().catch(() => {});
    };
  }, [nav?.lines, voice]);
  useEffect(() => {
    if (!nav || !voice || lost || reroute || nav.arrived) {
      if (lost || reroute || nav?.arrived) Speech.stop().catch(() => {});
      return;
    }
    const step = nav.steps[nav.index],
      left = step.meters - nav.progress;
    if (left > Math.max(140, (fix.current?.speed || 0) * 12) || left < 0 || said.current === step) return;
    said.current = step;
    Speech.speak(step.text, { rate: 1 });
  }, [nav, voice, lost, reroute]);
  const left = nav ? nav.steps[nav.index].meters - nav.progress : Infinity;
  const speed=Math.max(0,fix.current?.speed||0);
  const zoom=left<Math.max(110,speed*7)?17:left<Math.max(360,speed*18)?16:speed>25?14:speed>15?14.75:15.5;
  const [level, adjust] = useState(15);
  useEffect(() => {
    if (!nav || lost || level===zoom) return;
    // Ramp zoom changes while MapLibre continues to follow the native course.
    const timer = setTimeout(() => {
      adjust(value => value + Math.sign(zoom-value)*Math.min(.5,Math.abs(zoom-value)));
    }, 350);
    return () => clearTimeout(timer);
  }, [zoom, nav?.lines, lost, level]);
  return {
    zoom: nav ? level : 15,
    lost,
    voice,
    toggle: () => {
      toggle(!voice);
      AsyncStorage.setItem(key, !voice ? '1' : '0').catch(() => {});
    },
  };
}
const s = StyleSheet.create({
  sheet: {
    backgroundColor: '#17181DF7',
    marginHorizontal: 10,
    marginBottom: 8,
    padding: 12,
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 24,
    gap: 9,
  },
  icon: {
    borderWidth: 1,
    borderRadius: 25,
    width: 46,
    height: 46,
    backgroundColor: '#17181DF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    borderWidth: 1,
    borderColor: ink.line,
    backgroundColor: ink.raised,
    borderRadius: 15,
    paddingHorizontal: 11,
    paddingVertical: 9,
    minHeight: 44,
    justifyContent: 'center',
  },
  active: { backgroundColor: '#162C36', borderColor: ink.navigation },
});
