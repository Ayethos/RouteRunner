import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

export function useFriendSharing(enabled, riding, location, requestSocial) {
  const [sharing, setSharing] = useState(false);
  const [paused, setPaused] = useState(false);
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
    setPaused(false);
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
      setPaused(AppState.currentState !== 'active');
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
          if (share.current !== id) return;
          if (ok) {
            setPaused(AppState.currentState !== 'active');
          } else {
            setPaused(true);
            share.current = null;
            resume.current?.();
          }
        }).catch(() => {
          if (share.current === id) setPaused(true);
        }).finally(() => { posting = false; });
      } else if (!posting) {
        setPaused(true);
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
        else if (optedIn.current) setPaused(true);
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

  return { pins, sharing, paused, starting, toggle, stop };
}

export function FriendsPanel({ requestSocial, onIncomingCount, ranks }) {
  const [handle, setHandle] = useState('');
  const [rows, setRows] = useState([]);
  const [cards, setCards] = useState(new Map());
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
      const [next, profiles] = await Promise.all([
        request.current('list'),
        request.current('cards').catch(() => null),
      ]);
      setCards(new Map((profiles ?? []).map((card) => [card.user_id, card])));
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
      <Text style={styles.detail}>Add riders by @username. Accepted friends can see your profile card and your live pin when you share a ride.</Text>
      <TextInput accessibilityLabel="Friend username" placeholder="@username" placeholderTextColor="#aaa"
        autoCapitalize="none" autoCorrect={false} maxLength={25} value={handle} onChangeText={setHandle} style={styles.input} />
      <FriendAction label="Send request" disabled={busy || !/^[a-z0-9_]{3,24}$/.test(clean)}
        onPress={() => change('request', { handle: clean })} />
      {message ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text> : null}
      {!busy && !rows.length && !message && <Text style={styles.detail}>No friends or requests yet.</Text>}
      {rows.map((row) => {
        const accepted = row.status === 'friend';
        const card = accepted ? cards.get(row.user_id) : null;
        const name = card?.display_name || '';
        const rank = ranks[(card?.rank_level ?? 0) - 1];
        const handleLabel = `@${row.handle}`;
        return (
          <View key={row.user_id} style={styles.card}>
            <View style={styles.identity}>
              <View style={styles.avatar} accessible={false}>
                <Text style={styles.avatarLetter}>{Array.from(name || row.handle)[0].toUpperCase()}</Text>
              </View>
              <View style={styles.identityCopy}>
                <Text style={styles.profileName} numberOfLines={2}>{name || handleLabel}</Text>
                {name ? <Text style={styles.detail}>{handleLabel}</Text> : null}
                {rank ? <Text style={[styles.rank, { color: rank.color }]}>Rank {card.rank_level} · {rank.name}</Text>
                  : !accepted && <Text style={styles.detail}>{row.status === 'incoming' ? 'Friend request' : 'Request sent'}</Text>}
              </View>
            </View>
            <View style={styles.actions}>
              {row.status === 'incoming' && <FriendAction label="Accept" disabled={busy}
                onPress={() => change('accept', { user_id: row.user_id })} />}
              <FriendAction destructive label={accepted ? 'Remove' : row.status === 'incoming' ? 'Decline' : 'Cancel request'}
                disabled={busy} onPress={() => change('remove', { user_id: row.user_id })} />
            </View>
          </View>
        );
      })}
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
  card: { backgroundColor: 'rgba(45,35,56,0.64)', padding: 14, borderRadius: 20, gap: 10,
    borderWidth: 1, borderColor: 'rgba(235,215,255,0.22)' },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  identityCopy: { flex: 1, gap: 3 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(208,154,255,0.16)', borderWidth: 1, borderColor: 'rgba(208,154,255,0.4)' },
  avatarLetter: { color: '#f4e5ff', fontSize: 19, fontWeight: '800' },
  profileName: { color: '#fff', fontSize: 18, fontWeight: '800' },
  rank: { fontSize: 13, fontWeight: '700' },
  detail: { color: '#ddd4e0', fontSize: 14 },
  name: { color: '#fff', fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: '#292330', color: '#fff', borderRadius: 12, padding: 12, fontSize: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  button: { backgroundColor: 'rgba(100,72,105,0.45)', alignSelf: 'flex-start', padding: 12, borderRadius: 12, minHeight: 44 },
  destructive: { color: '#ff7b85' },
  disabled: { opacity: 0.5 },
});
