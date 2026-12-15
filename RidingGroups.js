import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { Alert, AppState, FlatList, Image, Keyboard, ScrollView, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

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
      if (!activeRide.viewOnly) void Promise.resolve(pending).then(() => request('room:stop', { room })).catch(() => {});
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

const rideStatuses = { going: 'Going', en_route: 'On the way', arrived: 'Arrived', riding: 'Riding' };
const emptyFix = { current: null };

export function RidingGroups({ request, friends, routes, room: selection, renderMember, rideTools, onRoomChange, unread, onRead, onStart, onPlan }) {
  const [groups, setGroups] = useState(null);
  const [avatarPreviews, setAvatarPreviews] = useState({});
  const [details, setDetails] = useState(null);
  const [name, setName] = useState('');
  const [section, setSection] = useState('Chat');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(null);
  const [share, setShare] = useState(false);
  const writing = useRef(false);
  const invitation = selection?.invited ? selection : null;
  const room = invitation ? null : selection;
  const [departure, setDeparture] = useState(null);
  const [meetup, setMeetup] = useState(null);
  const [showMap, setShowMap] = useState(false);
  const roomId = room?.id;
  const [memberProfiles, setMemberProfiles] = useState(null);
  const [memberError, setMemberError] = useState('');
  const [selectedMember, setSelectedMember] = useState(null);
  const membersVersion = JSON.stringify(details?.members ?? []);
  useEffect(() => {
    if (!roomId || section !== 'Members') return;
    let active = true;
    setMemberError('');
    void request('room:memberProfiles', { room_id: roomId }).then((profiles) => {
      if (active) setMemberProfiles(profiles);
    }).catch((err) => {
      if (active) setMemberError(err.message);
    });
    return () => { active = false; };
  }, [roomId, section, membersVersion, request]);
  const selectedProfile = memberProfiles?.find(({ handle }) => handle === selectedMember);
  const revision = details?.revision;
  const canViewMap = Boolean(roomId && revision && details?.route && section === 'Ride' && showMap);
  const watchedRide = useMemo(() => canViewMap
    ? { id: roomId, revision, share: false, viewOnly: true } : null, [canViewMap, revision, roomId]);
  const viewerPins = useRoomRide(request, watchedRide, canViewMap, emptyFix);

  const groupMembership = JSON.stringify((groups ?? []).filter((group) => group.accepted).map((group) => group.id).sort());
  useEffect(() => {
    if (roomId || groupMembership === '[]') return;
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (loading || AppState.currentState !== 'active') return;
      loading = true;
      try {
        const previews = await request('room:avatars');
        if (active) setAvatarPreviews(previews);
      } catch {
        if (active) setAvatarPreviews({});
      } finally { loading = false; }
    };
    void refresh();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => { active = false; listener.remove(); };
  }, [groupMembership, request, roomId]);
  useEffect(() => {
    let alive = true;
    let reading = false;
    const refresh = async () => {
      if (reading || writing.current || AppState.currentState !== 'active') return;
      reading = true;
      try {
        const value = await request(roomId ? 'room:read' : 'room:list', roomId ? { room: roomId } : {});
        if (!alive || writing.current) return;
        if (roomId) {
          setDetails(value);
          onRoomChange((current) => current?.id === roomId && value?.name && current.name !== value.name
            ? { ...current, name: value.name } : current);
        } else setGroups(value);
      } catch (err) {
        if (alive) setError(err.message);
      } finally { reading = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, [onRoomChange, request, roomId]);

  const act = async (action, args, done) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try { done?.(await request(`room:${action}`, args)); }
    catch (err) { setError(err.message); }
    finally { writing.current = false; setBusy(false); }
  };
  useEffect(() => {
    if (roomId) return;
    setDetails(null);
    setError('');
  }, [roomId]);

  const open = (group) => {
    setDetails(null);
    setPicker(null);
    setSection('Chat');
    setMemberProfiles(null);
    setSelectedMember(null);
    setShowMap(false);
    setShare(false);
    setError('');
    Keyboard.dismiss();
    onRoomChange(group);
  };

  const chooseSection = (item) => {
    Keyboard.dismiss();
    setSelectedMember(null);
    setSection(item);
  };
  const beginPlanEdit = () => {
    const planned = details.departure_at ? new Date(details.departure_at) : null;
    setDeparture(planned && planned > new Date() ? planned : rideTools.defaultDeparture());
    setMeetup(details.meetup);
    setPicker('plan');
  };
  const savePlan = () => act('plan', { room: roomId, revision, meetup, departure_at: departure.toISOString() },
    () => setPicker(null));
  const joinRide = () => act('status', { room: roomId, revision, status: 'going' },
    () => setDetails((current) => current ? { ...current, my_status: 'going' } : current));
  const visibleGroups = (groups ?? []).filter((group) => !invitation || group.id === invitation.id);
  const rideSummary = details?.route && (
    <View style={styles.pinnedRide}>
      <Text style={styles.title}>{details.route.name}</Text>
      <Text style={styles.text}>{details.meetup?.label || details.route.originLabel || 'Route start'}</Text>
      <Text style={styles.delivery}>{details.departure_at
        ? new Date(details.departure_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
        : 'Departure time to be set'}</Text>
      {section === 'Chat' && <View style={styles.row}>
        <Action label="View ride" onPress={() => chooseSection('Ride')} />
        <Action label="Live group map" onPress={() => { setShowMap(true); chooseSection('Ride'); }} />
      </View>}
    </View>
  );

  if (!room) return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.text}>{error}</Text> : null}
      {invitation && <Action label="All groups" onPress={() => onRoomChange(null)} />}
      {invitation && !visibleGroups.length && <Text style={styles.text}>{groups ? 'This invitation may have expired.' : 'Loading invitation…'}</Text>}
      {!invitation && <>
      <TextInput accessibilityLabel="Group name" placeholder="Group name" placeholderTextColor="#aabacb"
        value={name} onChangeText={setName} maxLength={60} style={styles.input} />
      <Action label="Create group" disabled={busy || !name.trim()} onPress={() =>
        act('create', { name }, (id) => { open({ id, name }); setName(''); })} />
      </>}
      <View style={styles.groupList}>
        {visibleGroups.map((group) => group.accepted ? (
          <Pressable key={group.id} accessibilityRole="button"
            accessibilityLabel={unread[group.id] ? `${group.name}, ${unread[group.id]} unread` : group.name}
            disabled={busy} onPress={() => open(group)}
            style={({ pressed }) => [styles.groupTile, pressed && styles.groupTilePressed]}>
            <View style={[styles.fill, styles.groupIdentity]}>
              <Text style={styles.title}>{group.name}</Text>
              {avatarPreviews[group.id] && <MemberLineup preview={avatarPreviews[group.id]} />}
            </View>
            {unread[group.id] > 0 && <View style={styles.unreadBadge}>
              <Text style={styles.unreadText}>{unread[group.id]}</Text>
            </View>}
            <Text accessible={false} style={styles.groupChevron}>›</Text>
          </Pressable>
        ) : (
          <View style={styles.card} key={group.id}>
            <Text style={styles.title}>{group.name}</Text>
            <Action label="Accept invitation" disabled={busy} onPress={() =>
              act('accept', { room: group.id }, (accepted) => {
                if (accepted) open(group);
                else setError('This invitation is no longer available.');
              })} />
            <Action label="Decline invitation" disabled={busy}
              onPress={() => act('leave', { room: group.id }, () => { setGroups((rows) => rows.filter(({ id }) => id !== group.id)); onRoomChange(null); })} />
          </View>
        ))}
      </View>
  </ScrollView>;

  return <View style={styles.fill}>
    <View style={styles.sectionTabs}>
      {['Chat', 'Ride', 'Members'].map((item) => (
        <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: section === item }}
          onPress={() => chooseSection(item)}
          style={[styles.sectionTab, section === item && styles.selectedTab]}>
          <Text style={section === item ? styles.selectedText : styles.author}>{item}</Text>
        </Pressable>
      ))}
    </View>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.text}>{error}</Text> : null}
    {section === 'Chat' && rideSummary}
    <View style={section === 'Chat' ? styles.fill : styles.hidden}>
      <RoomChat key={roomId} roomId={roomId} request={request} active={section === 'Chat'}
        unread={unread[roomId]} onRead={onRead} />
    </View>
    {section !== 'Chat' && <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
      {!details && !error && <Text style={styles.text}>Loading group…</Text>}
      {details && (section === 'Ride' ? (
        <View style={styles.card}>
          <Text style={styles.title}>Group ride</Text>
          {rideSummary || <Text style={styles.text}>Choose a saved route or create one for the group.</Text>}
          {details.can_edit && details.route && <Action label="Edit meetup and departure" disabled={busy} onPress={beginPlanEdit} />}
          {picker === 'plan' && departure && <>
            {rideTools.renderPlanFields({ departure, setDeparture, meetup, setMeetup, busy })}
            <Action label="Save ride details" disabled={busy} onPress={savePlan} />
            <Action label="Cancel" disabled={busy} onPress={() => setPicker(null)} />
          </>}
          {details.can_edit !== false && <Action label={details.route ? 'Change route' : 'Set route'} disabled={busy}
            onPress={() => setPicker(picker === 'route' ? null : 'route')} />}
          {picker === 'route' && <>
            <Action label="Create new route" disabled={busy} onPress={() => onPlan(room)} />
            {routes.map((route, index) => (
              <Action key={index} label={route.name} disabled={busy}
                onPress={() => act('route', { room: roomId, route }, () => setPicker(null))} />
            ))}
          </>}
          {details.route && <>
            {!details.my_status && <Action label="I’m in" disabled={busy} onPress={joinRide} />}
            {details.attendance?.map(({ handle, status }) => <Text key={handle} style={styles.text}>
              @{handle} · {rideStatuses[status]}
            </Text>)}
            <View style={styles.row}>
              <Text style={[styles.text, { flex: 1 }]}>Share my live location during this ride</Text>
              <Switch accessibilityLabel="Share my live location during this ride" value={share} onValueChange={setShare} />
            </View>
            <Action label={showMap ? 'Hide group map' : 'View group map'} onPress={() => setShowMap((current) => !current)} />
            {showMap && <>
              {rideTools.renderMap(details.meetup?.point ?? details.route.waypoints?.[0], viewerPins, details.route)}
              {viewerPins.length > 0 && <>
                <Text style={styles.delivery}>Directions use the rider’s current pin as a fixed destination. Their live pin keeps updating.</Text>
                {viewerPins.map((pin) => <Action key={pin.user_id} label={`Catch up to @${pin.handle}`} disabled={busy}
                  onPress={() => rideTools.catchUp(roomId, details, share, pin)} />)}
              </>}
              {!viewerPins.length && <Text style={styles.delivery}>No riders sharing live location yet</Text>}
            </>}
            {details.my_status && <>
            <Action label="Directions to meetup" onPress={() => onStart(roomId, details, share, true)} />
            <Action label="View group route" onPress={() => onStart(roomId, details, share, false)} />
            </>}
          </>}
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.title}>Members</Text>
          {memberError ? <Text style={styles.text}>{memberError}</Text> : null}
          {!memberProfiles && !memberError && <Text style={styles.text}>Loading members…</Text>}
          {selectedProfile ? <>
            <Action label="Back to members" onPress={() => setSelectedMember(null)} />
            <Text style={styles.title}>Rider profile</Text>
            {renderMember(selectedProfile, null, true)}
            {details.attendance?.filter(({ handle }) => handle === selectedProfile.handle).map(({ handle, status }) =>
              <Text key={handle} style={styles.text}>Ride status · {rideStatuses[status]}</Text>)}
          </> : memberProfiles?.map((member) => (
            <View key={member.handle}>
              {renderMember(member, member.accepted ? () => setSelectedMember(member.handle) : null)}
            </View>
          ))}
          {!selectedProfile && <Action label="Invite friends" onPress={() => setPicker(picker === 'friends' ? null : 'friends')} />}
          {!selectedProfile && picker === 'friends' && friends.filter((friend) => !details.members.some((member) => member.handle === friend.handle))
            .map((friend) => <Action key={friend.user_id} label={`Invite @${friend.handle}`} disabled={busy}
              onPress={() => act('invite', { room: roomId, rider: friend.user_id }, () => setPicker(null))} />)}
        </View>
      ))}
      {section === 'Members' && <Action label="Leave group" disabled={busy} onPress={() => Alert.alert('Leave this group?', 'The group stays open for its other members.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Leave', style: 'destructive', onPress: () => act('leave', { room: roomId }, () => {
          setGroups((rows) => rows.filter(({ id }) => id !== roomId));
          onRoomChange(null);
        }) },
      ])} />}
    </ScrollView>}
  </View>;
}

function MemberLineup({ preview }) {
  return <View style={styles.avatarRow}>
    {preview.members.map((member) => <MemberAvatar key={member.handle} member={member} />)}
    {preview.extra > 0 && <View style={styles.avatar} accessible accessibilityLabel={`${preview.extra} more members`}>
      <Text style={styles.avatarText}>+{preview.extra}</Text>
    </View>}
  </View>;
}

function MemberAvatar({ member }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [member.avatar_jpeg]);
  return <View style={styles.avatar} accessible accessibilityLabel={`@${member.handle}`}>
    {member.avatar_jpeg && !failed ? (
      <Image style={StyleSheet.absoluteFill} source={{ uri: `data:image/jpeg;base64,${member.avatar_jpeg}` }}
        onError={() => setFailed(true)} />
    ) : <Text style={styles.avatarText}>{member.handle[0].toUpperCase()}</Text>}
  </View>;
}

function RoomChat({ roomId, request, active, unread, onRead }) {
  const [messages, setMessages] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const list = useRef(null);
  const version = useRef(0);
  const sending = useRef(new Set());
  const marker = useRef(null);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    let reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState !== 'active') return;
      reading = true;
      const snapshot = version.current;
      try {
        const rows = await request('room:chat', { room_id: roomId });
        if (!mounted || snapshot !== version.current) return;
        setMessages(rows);
        const confirmed = new Set(rows.filter((row) => row.own).map((row) => row.client_id));
        setOutbox((items) => items.filter((item) => !confirmed.has(item.client_id)));
        setError('');
      } catch (err) {
        if (mounted) setError(err.message || 'Could not refresh chat.');
      } finally { reading = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 1000);
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh(); });
    const notifications = Notifications.addNotificationReceivedListener(({ request: notice }) => {
      if (notice.content.data?.roomId === roomId) void refresh();
    });
    return () => {
      mounted = false;
      clearInterval(timer);
      appState.remove();
      notifications.remove();
    };
  }, [active, request, roomId]);

  const latest = messages.at(-1)?.id;
  useEffect(() => {
    if (!active || !unread || !latest || AppState.currentState !== 'active' || marker.current === latest) return;
    marker.current = latest;
    void onRead(roomId, latest).catch(() => { if (marker.current === latest) marker.current = null; });
  }, [active, latest, onRead, roomId, unread]);

  const send = async (item) => {
    if (sending.current.has(item.client_id)) return;
    sending.current.add(item.client_id);
    setOutbox((items) => [...items.filter((entry) => entry.client_id !== item.client_id), { ...item, failed: false }]);
    try {
      const confirmed = await request('room:chat', { room_id: roomId, body_text: item.body, message_key: item.client_id });
      version.current += 1;
      setMessages((rows) => [...rows.filter((row) => row.id !== confirmed.id), confirmed]
        .sort((a, b) => a.id - b.id).slice(-50));
      setOutbox((items) => items.filter((entry) => entry.client_id !== item.client_id));
    } catch {
      setOutbox((items) => items.map((entry) => entry.client_id === item.client_id ? { ...entry, failed: true } : entry));
    } finally { sending.current.delete(item.client_id); }
  };
  const submit = () => {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    void send({ own: true, body, sent_at: new Date().toISOString(), client_id: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };
  const moderate = (entry) => {
    Alert.alert(entry.handle ? `@${entry.handle}` : 'Message options', 'Manage this chat message.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', onPress: () => void request('room:report', { room: roomId, id: entry.id })
        .then(() => Alert.alert('Report sent')).catch((err) => setError(err.message)) },
      { text: 'Block', style: 'destructive', onPress: () => void request('block', { user_id: entry.sender })
        .then(() => {
          version.current += 1;
          setMessages((rows) => rows.filter(({ sender }) => sender !== entry.sender));
        }).catch((err) => setError(err.message)) },
    ]);
  };

  const thread = [...messages, ...outbox].reverse();
  return <View style={styles.fill}>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.text}>{error}</Text> : null}
    <FlatList ref={list} inverted keyboardShouldPersistTaps="always" keyboardDismissMode="on-drag"
      data={thread}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 48 }}
      keyExtractor={(item) => item.client_id ? `local-${item.client_id}` : `message-${item.id}`}
      contentContainerStyle={styles.thread}
      renderItem={({ item, index }) => {
        const previous = thread[index + 1];
        const grouped = previous && (item.own ? previous.own : item.sender && previous.sender === item.sender)
          && Math.abs(Date.parse(item.sent_at) - Date.parse(previous.sent_at)) < 120000;
        return (
          <Pressable style={[styles.bubble, !grouped && styles.newBubbleGroup, item.own && styles.ownBubble]}
            accessibilityHint={item.failed ? 'Tap to retry' : !item.own && item.sender ? 'Long press for message options' : undefined}
            onPress={item.failed ? () => void send(item) : undefined}
            onLongPress={!item.own && item.sender ? () => moderate(item) : undefined}
            accessibilityActions={!item.own && item.sender ? [{ name: 'activate', label: 'Message options' }] : undefined}
            onAccessibilityAction={!item.own && item.sender ? () => moderate(item) : undefined}>
            {!item.own && !grouped && <Text style={styles.author}>{item.handle ? `@${item.handle}` : 'Former rider'}</Text>}
            <Text style={styles.messageText}>{item.body}</Text>
            {!item.id ? <Text style={styles.delivery}>{item.failed ? 'Couldn’t send · Tap to retry' : 'Sending…'}</Text>
              : !grouped && <Text style={styles.delivery}>
                {new Date(item.sent_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </Text>}
          </Pressable>
        );
      }} />
    <View style={styles.composer}>
      <TextInput accessibilityLabel="Group message" placeholder="Message" placeholderTextColor="#aabacb"
        value={draft} onChangeText={setDraft} multiline maxLength={1000} style={[styles.input, styles.composerInput]} />
      <Action label="Send" disabled={!draft.trim()} onPress={submit} />
    </View>
  </View>;
}

function Action({ label, disabled, onPress }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, disabled && { opacity: 0.5 }]}><Text style={styles.author}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  pinnedRide: { backgroundColor: '#182D3C', borderColor: '#365969', borderWidth: 1, borderRadius: 12, padding: 10, gap: 4 },
  groupList: { gap: 14, paddingTop: 8 },
  groupTile: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 70,
    borderRadius: 16, borderWidth: 1, borderColor: '#364657', backgroundColor: '#172330' },
  groupTilePressed: { backgroundColor: '#243747', borderColor: '#27D4F2' },
  groupIdentity: { gap: 8 },
  groupChevron: { color: '#AFCBD8', fontSize: 26 },
  unreadBadge: { backgroundColor: '#27D4F2', borderRadius: 11, minWidth: 22, height: 22,
    paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  unreadText: { color: '#0B1119', fontSize: 12, fontWeight: '800' },
  avatarRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  avatar: { width: 28, height: 28, borderRadius: 14, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#244052', borderWidth: 1, borderColor: '#416175' },
  avatarText: { color: '#E0F6FF', fontSize: 11, fontWeight: '700' },
  list: { gap: 10, paddingVertical: 12 },
  sectionTabs: { flexDirection: 'row', gap: 6, marginVertical: 8 },
  sectionTab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 10, backgroundColor: '#192937' },
  selectedTab: { backgroundColor: '#27D4F2' },
  selectedText: { color: '#0B1119', fontWeight: '800' },
  thread: { paddingVertical: 12, gap: 4 },
  bubble: { alignSelf: 'flex-start', maxWidth: '85%', borderRadius: 16, backgroundColor: '#25303F', paddingHorizontal: 13, paddingVertical: 9, gap: 4 },
  newBubbleGroup: { marginBottom: 8 },
  ownBubble: { alignSelf: 'flex-end', backgroundColor: '#07596E' },
  messageText: { color: '#F5F8FC', fontSize: 16, lineHeight: 22 },
  delivery: { color: '#bfd2e0', fontSize: 12 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', paddingVertical: 8, gap: 8 },
  composerInput: { flex: 1, maxHeight: 110, backgroundColor: '#151D28' },
  card: { backgroundColor: '#151D28', padding: 14, borderRadius: 16, gap: 10 },
  title: { color: '#fff', fontWeight: '800', fontSize: 18 },
  text: { color: '#e0eaf5', fontSize: 15 },
  author: { color: '#27D4F2', fontWeight: '700', fontSize: 15 },
  input: { color: '#fff', borderColor: '#465463', borderWidth: 1, borderRadius: 10, minHeight: 44, padding: 10 },
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#192937' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
