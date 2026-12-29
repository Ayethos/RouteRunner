import React, { useState, useEffect, useRef } from 'react';
import { View, Text, Pressable, Image, Alert, Linking, Platform } from 'react-native';
import MapLibreGL from '@maplibre/maplibre-react-native';
import { ink } from './Design';
import { cardRank, riderInitials, markerOffsets } from './mapRiders';

export function useInvite(accountId, request, open) {
  const opened = useRef('');
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    const check = (url) => {
      const token = /^joyryde:\/\/join\/([\da-f-]{36})$/i.exec(url || '')?.[1];
      if (!active || !token || token === opened.current) return;
      opened.current = token;
      Alert.alert(
        'Join this riding group?',
        'Members will see your rider profile. This does not start location sharing.',
        [
          {
            text: 'Cancel',
            onPress: () => {
              opened.current = '';
            },
          },
          {
            text: 'Join',
            onPress: () =>
              request('room:plus:joinLink', { token })
                .then((group) => {
                  if (active) open(group);
                })
                .catch(() => {
                  opened.current = '';
                  Alert.alert('Invitation unavailable', 'Ask the group admin for a fresh link.');
                }),
          },
        ],
      );
    };
    const sub = Linking.addEventListener('url', (e) => check(e.url));
    Linking.getInitialURL()
      .then(check)
      .catch(() => {});
    return () => {
      active = false;
      sub.remove();
    };
  }, [accountId, request]);
}

export function useGroupMap({ room, pins, camera, follow, setFollow, here }) {
  const [fit, setFit] = useState(false);
  const [heading, setHeading] = useState(0);
  const key = room?.id;
  useEffect(() => {
    if (!key || follow) setFit(false);
  }, [key, follow]);
  useEffect(() => {
    if (!fit || !key || follow || !pins.length) return;
    const xs = pins.map((p) => p.lon),
      ys = pins.map((p) => p.lat);
    if (here) {
      xs.push(here[0]);
      ys.push(here[1]);
    }
    camera.current?.fitBounds(
      [Math.max(...xs) + 0.001, Math.max(...ys) + 0.001],
      [Math.min(...xs) - 0.001, Math.min(...ys) - 0.001],
      [165, 55, 200, 55],
      500,
    );
  }, [fit, pins, key, follow]);
  const toggle = () => {
    setFollow(fit);
    setFit(!fit);
  };
  return { heading, setHeading, fit, toggle, setFit };
}

export function RiderMarkers({ pins, groupPins = pins, zoom, heading = 0, here, distM, format, onFriendPress, labels }) {
  const offsets = React.useMemo(() => markerOffsets(pins, zoom, distM), [pins, zoom, distM]);
  return pins.map((pin, index) => {
    const group = groupPins.includes(pin);
    return (
      <RiderMarker key={pin.user_id} pin={pin} offset={offsets[index]} heading={heading}
        label={(labels || !group) && !offsets[index].crowded}
        here={here} distM={distM} format={format} onFriendPress={group ? null : onFriendPress} />
    );
  });
}

// Shared by the live map, group preview and off-screen indicators. The image
// only rerenders if the rider changes, even while the marker is interpolating.
export const RiderFace = React.memo(function RiderFace({ pin, small = false }) {
  const [failed, setFailed] = useState(null);
  const rank = cardRank(pin);
  const size = small ? 30 : 40;
  const border = small ? 2 : 3;
  const inner = size - 2 * border;
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, borderWidth: border,
      borderColor: rank?.color ?? '#8693AB', backgroundColor: ink.canvas,
      overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: small ? 11 : 14 }} numberOfLines={1}>
        {riderInitials(pin)}
      </Text>
      {pin.avatar_jpeg && failed !== pin.avatar_revision ? (
        <Image key={pin.avatar_revision} source={{ uri: 'data:image/jpeg;base64,' + pin.avatar_jpeg }}
          resizeMode="cover" onError={() => setFailed(pin.avatar_revision)}
          style={{ position: 'absolute', width: inner, height: inner, borderRadius: inner / 2 }} />
      ) : null}
    </View>
  );
});

function RiderMarker({ pin, offset, heading, label, here, distM, format, onFriendPress }) {
  const status = pin.stale
    ? 'Last seen'
    : pin.moving === true
      ? 'Moving'
      : pin.moving === false
        ? 'Stopped or slow'
        : 'Live';
  const color = pin.stale
    ? ink.muted
    : pin.moving === false
      ? '#FFCB76'
      : pin.moving
        ? ink.live
        : ink.navigation;
  const rank = cardRank(pin);
  const [pos, move] = useState([pin.lon, pin.lat]);
  const last = useRef(pos);
  useEffect(() => {
    const point = [pin.lon, pin.lat], from = last.current;
    const show = p => { last.current = p; move(p); };
    const distance = distM(from, point);
    if (pin.stale || distance > 180 || distance < 2) {
      show(point);
      return;
    }
    const start = Date.now();
    const id = setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / 450);
      show(from.map((v, i) => v + (point[i] - v) * t));
      if (t === 1) clearInterval(id);
    }, 50);
    return () => clearInterval(id);
  }, [pin.lon, pin.lat, pin.stale, distM]);
  const handle = '@' + pin.handle;
  const details = [rank?.name, status, here && format(distM(here, [pin.lon, pin.lat])) + ' away (straight line)']
    .filter(Boolean).join(' · ');
  // iOS MarkerView wraps PointAnnotation, which can also emit a native selection.
  const lastTap = useRef(0);
  const show = () => {
    const now = Date.now();
    if (now - lastTap.current < 400) return;
    lastTap.current = now;
    if (onFriendPress) onFriendPress(pin.user_id);
    else Alert.alert(handle, details);
  };
  // Move the native annotation and its touch area together. Crowded pins have a
  // fixed width and no label, so their offsets are independent of name length.
  const height = label ? 78 : 60;
  const anchor = { x: 0.5 - offset.x / 48, y: (30 - offset.y) / height };
  return (
    <MapLibreGL.MarkerView coordinate={pos} allowOverlap anchor={anchor}
      {...(Platform.OS === 'ios' ? { onSelected: show } : {})}>
      <Pressable
        collapsable={false}
        accessibilityRole="button"
        accessibilityLabel={handle + ', ' + details}
        onPress={show}
        style={{
          minWidth: 48, height, alignItems: 'center',
        }}
      >
        <View style={{ width: 48, height: 60, alignItems: 'center', justifyContent: 'center' }}>
          {Number.isFinite(pin.bearing) && pin.moving && !pin.stale && (
            <View style={{ position: 'absolute', height: 60, alignItems: 'center',
              transform: [{ rotate: pin.bearing - heading + 'deg' }] }}>
              <View style={{ borderBottomWidth: 10, borderBottomColor: color, borderLeftWidth: 6,
                borderRightWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent' }} />
            </View>
          )}
          <View style={{ backgroundColor: ink.canvas, padding: 2, borderRadius: 22 }}>
            <RiderFace pin={pin} />
            {!onFriendPress && <View style={{ position: 'absolute', bottom: 0, right: 0, width: 13, height: 13,
              borderRadius: 7, backgroundColor: color, borderWidth: 2, borderColor: ink.canvas }} />}
          </View>
        </View>
        {label && <Text numberOfLines={1} style={{ color: 'white', fontSize: 12, fontWeight: '700',
          maxWidth: 118, lineHeight: 18, paddingHorizontal: 6, borderRadius: 7, overflow: 'hidden',
          backgroundColor: ink.canvas }}>{handle}</Text>}
      </Pressable>
    </MapLibreGL.MarkerView>
  );
}
