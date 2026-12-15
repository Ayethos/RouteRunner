import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

export function useRoomRide(request, activeRide, riding, fixRef) {
  const [pins, setPins] = useState([]);
  useEffect(() => {
    if (!activeRide || !riding) return;
    let alive = true;
    let pending;
    let lastFix;
    let revision = 0;
    const room = activeRide.id;
    const stop = () => {
      revision += 1;
      lastFix = null;
      setPins([]);
      void Promise.resolve(pending).then(() => request('room:stop', { room })).catch(() => {});
    };
    const sync = () => {
      if (pending || AppState.currentState !== 'active') return;
      const version = revision;
      const fix = fixRef.current;
      const update = fix && activeRide.share && fix.timestamp !== lastFix && Date.now() - fix.timestamp < 5000;
      const payload = { room, revision: activeRide.revision };
      if (update) {
        payload.lon = Number(fix.point[0].toFixed(4));
        payload.lat = Number(fix.point[1].toFixed(4));
      }
      pending = request('room:pins', payload).then((rows) => {
        if (!alive || version !== revision || AppState.currentState !== 'active') return;
        if (update) lastFix = fix.timestamp;
        setPins(rows);
      }).catch(() => { if (alive) setPins([]); }).finally(() => { pending = null; });
    };
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') stop();
    });
    sync();
    const timer = setInterval(sync, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
      listener.remove();
      stop();
    };
  }, [request, activeRide, riding, fixRef]);
  return activeRide && riding ? pins : [];
}

export function RidingGroups({ request, friends, routes, initialRoom, unread, onRead, onStart, onPlan }) {
  const [groups, setGroups] = useState([]);
  const [room, setRoom] = useState(initialRoom ?? null);
  const [details, setDetails] = useState(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(null);
  const [share, setShare] = useState(false);
  const writing = useRef(false);
  const roomId = room?.id;
  const readMarker = useRef(null);
  const latestMessage = details?.messages.at(-1)?.id;
  useEffect(() => {
    if (!roomId || !latestMessage || AppState.currentState !== 'active' || !unread[roomId]) return;
    const marker = `${roomId}:${latestMessage}`;
    if (readMarker.current === marker) return;
    readMarker.current = marker;
    void onRead(roomId, latestMessage).catch(() => {
      if (readMarker.current === marker) readMarker.current = null;
    });
  }, [roomId, latestMessage, unread, onRead]);
  useEffect(() => {
    let alive = true;
    let reading = false;
    const refresh = async () => {
      if (reading || writing.current || AppState.currentState !== 'active') return;
      reading = true;
      try {
        const value = await request(roomId ? 'room:read' : 'room:list', roomId ? { room: roomId } : {});
        if (alive && !writing.current) (roomId ? setDetails : setGroups)(value);
      } catch (err) {
        if (alive) setError(err.message);
      } finally { reading = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, [request, roomId]);

  const act = async (action, args, done) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try { done?.(await request(`room:${action}`, args)); }
    catch (err) { setError(err.message); }
    finally { writing.current = false; setBusy(false); }
  };
  const open = (group) => {
    setDetails(null);
    setPicker(null);
    setMessage('');
    setShare(false);
    setError('');
    setRoom(group);
  };

  const moderate = (entry) => {
    Alert.alert(`@${entry.handle}`, 'Manage this chat message.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', onPress: () => void request('room:report', { room: roomId, id: entry.id }).then(() => Alert.alert('Report sent')).catch((err) => setError(err.message)) },
      { text: 'Block', style: 'destructive', onPress: () => void request('block', { user_id: entry.sender })
        .then(() => setDetails((current) => current && ({ ...current,
          messages: current.messages.filter(({ sender }) => sender !== entry.sender),
        }))).catch((err) => setError(err.message)) },
    ]);
  };

  return <View style={styles.stack}>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.text}>{error}</Text> : null}
    {!room ? <>
      <TextInput accessibilityLabel="Group name" placeholder="Group name" placeholderTextColor="#aabacb"
        value={name} onChangeText={setName} maxLength={60} style={styles.input} />
      <Action label="Create group" disabled={busy || !name.trim()} onPress={() =>
        act('create', { name }, (id) => { open({ id, name }); setName(''); })} />
      {groups.map((group) => <View style={styles.card} key={group.id}>
        <Text style={styles.title}>{group.name}{unread[group.id] ? ` · ${unread[group.id]} unread` : ''}</Text>
        <Action label={group.accepted ? 'Open group' : 'Accept invitation'} disabled={busy}
          onPress={() => group.accepted ? open(group) : act('accept', { room: group.id }, () => open(group))} />
        {!group.accepted && <Action label="Decline invitation" disabled={busy}
          onPress={() => act('leave', { room: group.id }, () => setGroups((rows) => rows.filter(({ id }) => id !== group.id)))} />}
      </View>)}
    </> : <>
      <Action label="‹ All groups" onPress={() => { setRoom(null); setError(''); }} />
      <Text accessibilityRole="header" style={styles.title}>{details?.name || room.name}</Text>
      {details && <>
        <View style={styles.card}>
          <Text style={styles.title}>Group ride</Text>
          <Text style={styles.text}>{details.route?.name || 'Choose a saved route or create one for the group.'}</Text>
          <Action label={details.route ? 'Change route' : 'Set route'} disabled={busy}
            onPress={() => setPicker(picker === 'route' ? null : 'route')} />
          {picker === 'route' && <>
            <Action label="Create new route" disabled={busy} onPress={() => onPlan(room)} />
            {routes.map((route, index) => (
              <Action key={index} label={route.name} disabled={busy}
                onPress={() => act('route', { room: roomId, route }, () => setPicker(null))} />
            ))}
          </>}
          {details.route && <>
            <View style={styles.row}>
              <Text style={[styles.text, { flex: 1 }]}>Share my live location during this ride</Text>
              <Switch accessibilityLabel="Share my live location during this ride" value={share} onValueChange={setShare} />
            </View>
            <Action label="Ride to route start" onPress={() => onStart(roomId, details, share, true)} />
            <Action label="Open group route" onPress={() => onStart(roomId, details, share, false)} />
          </>}
        </View>
        <View style={styles.card}>
          <Text style={styles.title}>Members</Text>
          {details.members.map(({ handle, accepted }) =>
            <Text key={handle} style={styles.text}>@{handle}{accepted ? '' : ' · Invited'}</Text>)}
          <Action label="Invite friends" onPress={() => setPicker(picker === 'friends' ? null : 'friends')} />
          {picker === 'friends' && friends.filter((friend) => !details.members.some((member) => member.handle === friend.handle))
            .map((friend) => <Action key={friend.user_id} label={`Invite @${friend.handle}`} disabled={busy}
              onPress={() => act('invite', { room: roomId, rider: friend.user_id }, () => setPicker(null))} />)}
        </View>
        <View style={styles.card}>
          <Text style={styles.title}>Chat</Text>
          {details.messages.map((entry) => <View key={entry.id} style={styles.stack}>
            <Text style={styles.author}>{entry.handle ? `@${entry.handle}` : 'Former rider'}</Text>
            <Text style={styles.text}>{entry.body}</Text>
            {!entry.own && entry.sender && entry.handle && <Action label="Message options" onPress={() => moderate(entry)} />}
          </View>)}
          <TextInput accessibilityLabel="Group message" placeholder="Message the group" placeholderTextColor="#aabacb"
            value={message} onChangeText={setMessage} multiline maxLength={1000} style={styles.input} />
          <Action label="Send message" disabled={busy || !message.trim()}
            onPress={() => act('message', { room: roomId, body: message }, () => setMessage(''))} />
        </View>
      </>}
      <Action label="Leave group" disabled={busy} onPress={() => Alert.alert('Leave this group?', 'The group stays open for its other members.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Leave', style: 'destructive', onPress: () => act('leave', { room: roomId }, () => {
          setGroups((rows) => rows.filter(({ id }) => id !== roomId));
          setRoom(null);
        }) },
      ])} />
    </>}
  </View>;
}

function Action({ label, disabled, onPress }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, disabled && { opacity: 0.5 }]}><Text style={styles.author}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  card: { backgroundColor: '#151D28', padding: 14, borderRadius: 16, gap: 10 },
  title: { color: '#fff', fontWeight: '800', fontSize: 18 },
  text: { color: '#e0eaf5', fontSize: 15 },
  author: { color: '#27D4F2', fontWeight: '700', fontSize: 15 },
  input: { color: '#fff', borderColor: '#465463', borderWidth: 1, borderRadius: 10, minHeight: 44, padding: 10 },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#192937' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
