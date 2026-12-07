import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

export function useFriendSharing(enabled, riding, location, requestSocial) {
  const [sharing, setSharing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [pins, setPins] = useState([]);
  const share = useRef(null);
  const optedIn = useRef(false);
  const resume = useRef(null);
  const pending = useRef(false);
  const generation = useRef(0);
  const request = useRef(requestSocial);
  request.current = requestSocial;

  const stop = useCallback(() => {
    generation.current += 1;
    optedIn.current = false;
    const id = share.current;
    share.current = null;
    setSharing(false);
    if (id) void request.current('stop', { share_id: id }).catch(() => {});
  }, []);

  const currentPosition = () => {
    const fix = location.current;
    if (!fix || AppState.currentState !== 'active' || Date.now() - fix.timestamp > 8000) return null;
    const [lon, lat] = fix.point;
    return { lon: Number(lon.toFixed(4)), lat: Number(lat.toFixed(4)) };
  };

  const start = async (resuming = false) => {
    if (!enabled || !riding || pending.current || share.current || AppState.currentState !== 'active') return;
    const position = currentPosition();
    if (!position) {
      if (!resuming) Alert.alert('Waiting for GPS', 'Try sharing again once JOYRYDE has your location.');
      return;
    }
    const version = ++generation.current;
    pending.current = true;
    if (!resuming) setStarting(true);
    try {
      const id = await request.current('start', position);
      if (!id) throw new Error('No sharing session');
      if (version !== generation.current || AppState.currentState === 'background') {
        void request.current('stop', { share_id: id }).catch(() => {});
        return;
      }
      share.current = id;
      optedIn.current = true;
      setSharing(true);
    } catch {
      if (!resuming && version === generation.current && AppState.currentState === 'active') {
        Alert.alert('Could not share your location', 'Ghost Mode is still on. Try again when you have a connection.');
      }
    } finally {
      pending.current = false;
      setStarting(false);
    }
  };

  resume.current = () => { if (optedIn.current) void start(true); };

  useEffect(() => {
    if (!riding) stop();
  }, [riding, stop]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let reading = false;
    let posting = false;
    let foregroundVersion = 0;
    const tick = async () => {
      if (AppState.currentState !== 'active') return;
      const id = share.current;
      const position = id && !posting ? currentPosition() : null;
      if (!id) {
        resume.current?.();
      } else if (position) {
        posting = true;
        void request.current('update', { ...position, share_id: id }).then((ok) => {
          if (!ok && share.current === id) {
            share.current = null;
            resume.current?.();
          }
        }).catch(() => {
          // Keep this ride's opt-in. A later heartbeat can recover after a brief network interruption.
        }).finally(() => { posting = false; });
      }
      if (reading) return;
      reading = true;
      const started = Date.now();
      const version = foregroundVersion;
      try {
        const rows = await request.current('pins');
        if (active && version === foregroundVersion && AppState.currentState === 'active') {
          setPins(rows.map((pin) => ({ ...pin, expires: started + pin.ttl_ms }))
            .filter((pin) => pin.expires > Date.now()));
        }
      } catch {
        if (active && version === foregroundVersion) setPins([]);
      } finally {
        reading = false;
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      foregroundVersion += 1;
      if (state !== 'active') {
        if (state !== 'inactive') stop();
        setPins([]);
      } else {
        void tick();
      }
    });
    void tick();
    const poll = setInterval(tick, 5000);
    const expiry = setInterval(() => {
      setPins((previous) => previous.some((pin) => pin.expires <= Date.now())
        ? previous.filter((pin) => pin.expires > Date.now()) : previous);
    }, 1000);
    return () => {
      active = false;
      subscription.remove();
      clearInterval(poll);
      clearInterval(expiry);
      stop();
    };
  }, [enabled, location, stop]);

  const toggle = () => {
    if (sharing) {
      stop();
      return;
    }
    Alert.alert('Share this ride with friends?', 'Accepted friends can see your current location on the map. Sharing pauses during brief system interruptions and stops when you turn on Ghost Mode, end the ride, switch apps, or lock your phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share this ride', onPress: () => start() },
    ]);
  };

  return { pins, sharing, starting, toggle, stop };
}

export function FriendsPanel({ requestSocial, onIncomingCount }) {
  const [handle, setHandle] = useState('');
  const [rows, setRows] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const request = useRef(requestSocial);
  request.current = requestSocial;

  const change = useCallback(async (action, args) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (action) await request.current(action, args);
      const next = await request.current('list');
      setRows(next);
      onIncomingCount(next.filter(({ status }) => status === 'incoming').length);
      if (action === 'request') setHandle('');
    } catch (error) {
      setMessage(error.message || 'Could not load friends. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [onIncomingCount]);

  useEffect(() => { void change(); }, [change]);
  const clean = handle.trim().replace(/^@/, '').toLowerCase();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
      <Text style={styles.detail}>Add a friend by their exact @username. Only accepted friends can see you when you share a ride.</Text>
      <TextInput accessibilityLabel="Friend username" placeholder="@username" placeholderTextColor="#aaa"
        autoCapitalize="none" autoCorrect={false} maxLength={25} value={handle} onChangeText={setHandle} style={styles.input} />
      <FriendAction label="Send request" disabled={busy || !/^[a-z0-9_]{3,24}$/.test(clean)}
        onPress={() => change('request', { handle: clean })} />
      {message ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text> : null}
      {rows.map((row) => (
        <View key={row.user_id} style={styles.card}>
          <Text style={styles.name}>@{row.handle}</Text>
          <Text style={styles.detail}>{row.status === 'friend' ? 'Friend' : row.status === 'incoming' ? 'Friend request' : 'Request sent'}</Text>
          <View style={styles.actions}>
            {row.status === 'incoming' && <FriendAction label="Accept" disabled={busy}
              onPress={() => change('accept', { user_id: row.user_id })} />}
            <FriendAction destructive label={row.status === 'friend' ? 'Remove' : row.status === 'incoming' ? 'Decline' : 'Cancel request'}
              disabled={busy} onPress={() => change('remove', { user_id: row.user_id })} />
          </View>
        </View>
      ))}
      <FriendAction label={busy ? 'Working…' : 'Refresh friends'} disabled={busy} onPress={() => change()} />
    </ScrollView>
  );
}

function FriendAction({ label, disabled, onPress, destructive }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}>
      <Text style={[styles.name, destructive && styles.destructive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 12 },
  card: { backgroundColor: '#292330', padding: 14, borderRadius: 14, gap: 6 },
  detail: { color: '#ddd4e0', fontSize: 14 },
  name: { color: '#fff', fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: '#292330', color: '#fff', borderRadius: 12, padding: 12, fontSize: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { backgroundColor: '#50334c', alignSelf: 'flex-start', padding: 12, borderRadius: 12, minHeight: 44 },
  destructive: { color: '#ff7b85' },
  disabled: { opacity: 0.5 },
});
