import React, { useState, useEffect, useRef } from 'react';
import { View, Text, Pressable, Image, Alert, Linking } from 'react-native';
import MapLibreGL from '@maplibre/maplibre-react-native';
import { ink, ui } from './Design';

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

export function useGroupMap({ room, pins, request, camera, follow, setFollow, here }) {
  const [faces, setFaces] = useState({});
  const [fit, setFit] = useState(false);
  const [heading, setHeading] = useState(0);
  const key = room?.id;
  const users = pins
    .map((p) => p.handle)
    .sort()
    .join('/');
  useEffect(() => {
    let active = true;
    setFaces({});
    if (key && users)
      request('room:memberProfiles', { room_id: key })
        .then((rows) => {
          if (active)
            setFaces(
              Object.fromEntries(
                rows.filter((r) => r.accepted && r.avatar_jpeg).map((r) => [r.handle, r.avatar_jpeg]),
              ),
            );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [key, users, request]);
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
  return { heading, setHeading, faces, fit, toggle, setFit };
}

export function GroupMarker({ offset=0,pin, map, here, distM, format }) {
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
  const [pos,move]=useState([pin.lon,pin.lat]);
  const last=useRef(pos);
  useEffect(()=>{
    const point=[pin.lon,pin.lat],from=last.current;
    const show=p=>{last.current=p;move(p)};
    if(pin.stale||distM(from,point)>180||distM(from,point)<2){show(point);return}
    const start=Date.now();
    const id=setInterval(()=>{
      const t=Math.min(1,(Date.now()-start)/450);
      show(from.map((v,i)=>v+(point[i]-v)*t));
      if(t===1)clearInterval(id)
    },50);
    return()=>clearInterval(id)
  },[pin.lon,pin.lat,pin.stale]);
  const face = map.faces[pin.handle];
  const show = () =>
    Alert.alert(
      '@' + pin.handle,
      status + (here ? ' · ' + format(distM(here, [pin.lon, pin.lat])) + ' away (straight line)' : ''),
    );
  return (
    <MapLibreGL.MarkerView coordinate={pos} allowOverlap>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'@' + pin.handle + ' ' + status}
        onPress={show}
        style={{ width: 56, height: 56, transform:[{translateX:Math.max(-76,Math.min(76,offset*38))}], alignItems: 'center', justifyContent: 'center' }}
      >
        {Number.isFinite(pin.bearing) && pin.moving && !pin.stale && (
          <View
            style={{
              position: 'absolute',
              width: 56,
              height: 56,
              alignItems: 'center',
              transform: [{ rotate: pin.bearing - map.heading + 'deg' }],
            }}
          >
            <View
              style={{
                borderBottomWidth: 11,
                borderBottomColor: color,
                borderLeftWidth: 6,
                borderRightWidth: 6,
                borderLeftColor: 'transparent',
                borderRightColor: 'transparent',
              }}
            />
          </View>
        )}
        <View
          style={{
            backgroundColor: ink.canvas,
            width: 36,
            height: 36,
            borderRadius: 18,
            borderWidth: 3,
            borderColor: color,
            overflow: 'hidden',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {face ? (
            <Image source={{ uri: 'data:image/jpeg;base64,' + face }} style={{ width: 30, height: 30 }} />
          ) : (
            <Text style={ui.label}>{pin.handle.slice(0, 1).toUpperCase()}</Text>
          )}
        </View>
      </Pressable>
    </MapLibreGL.MarkerView>
  );
}
