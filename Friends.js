import {FriendDashboard} from './ProfileHighlights';
import { ui, ink, BackButton, useNestedBack } from './Design';
import { RidingGroups } from './RidingGroups';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

export function useFriendSharing(enabled, riding, location, requestSocial, encountersEnabled, rideStartedAt) {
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
      if (!resuming && location.blocked) return Alert.alert('Location hidden', 'Check privacy zones and GPS before sharing.');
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
      if (id && location.blocked) {
        share.current = null;
        setPaused(true);
        void request.current('stop', { share_id: id }).catch(() => {});
      } else if (!id) {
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

  useEffect(() => {
    const ride = rideStartedAt.current;
    if (!enabled || !riding || !sharing || !encountersEnabled || !ride) return;
    let active = true;
    let busy = false;
    let activeShare;
    let lastTimestamp;
    const disable = (id) => request.current('encounter:disable', { ride, share_id: id }).catch(() => {});
    const sample = async () => {
      const id = share.current;
      const fix = location.current;
      if (!active || busy || !id || !fix || AppState.currentState !== 'active' ||
        fix.timestamp <= lastTimestamp || Date.now() - fix.timestamp > 2500 || fix.accuracy > 20) return;
      busy = true;
      try {
        if (activeShare !== id) {
          const ok = await request.current('encounter:enable', { ride, share_id: id });
          if (!active) { if (ok) await disable(id); return; }
          if (!ok || share.current !== id) return;
          activeShare = id;
        }
        if (AppState.currentState !== 'active' || share.current !== id || location.blocked || Date.now() - fix.timestamp > 2500) return;
        const [lon, lat] = fix.point;
        lastTimestamp = fix.timestamp;
        await request.current('encounter:sample', {
          ride, share_id: id, lon, lat, accuracy: fix.accuracy, timestamp: Math.round(fix.timestamp),
        });
      } catch {
        // Drop stale samples. Matching resumes with fresh foreground fixes.
      } finally {
        busy = false;
      }
    };
    void sample();
    const timer = setInterval(sample, 1000);
    return () => {
      active = false;
      clearInterval(timer);
      if (activeShare) void disable(activeShare);
    };
  }, [enabled, riding, sharing, encountersEnabled, rideStartedAt, location]);

  const toggle = () => {
    if (sharing) {
      stop();
      return;
    }
    const encounterNote = encountersEnabled ? ' Nearby opted-in riders may see your username in their recap.' : '';
    Alert.alert('Share this ride with friends?', 'Accepted friends can see your current location on the map. Sharing pauses during brief system interruptions and stops when you turn on Ghost Mode, end the ride, switch apps, or lock your phone.' + encounterNote, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share this ride', onPress: () => start() },
    ]);
  };

  return { pins, sharing, paused, starting, toggle, stop };
}

export function RideEncounters({ ride, requestSocial }) {
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const refresh = useCallback(async () => {
    try {
      setPeople(await requestSocial('encounter:list', { ride }));
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, [ride, requestSocial]);
  useEffect(() => { void refresh(); }, [refresh]);

  const act = async (person, action) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await requestSocial(action, action === 'request' ? { handle: person.handle } : { user_id: person.user_id });
      setPeople((rows) => action === 'block' ? rows.filter((row) => row.user_id !== person.user_id)
        : rows.map((row) => row.user_id !== person.user_id ? row : {
          ...row, status: action === 'request' ? 'outgoing' : 'friend',
        }));
      if (action !== 'block') void refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  if (!people.length && !error) return null;
  return (
    <>
      <Text accessibilityRole="header" style={styles.profileName}>Riders you crossed paths with</Text>
      {error && <Text accessibilityLiveRegion="polite" style={styles.detail}>{error}</Text>}
      {people.map((person) => (
        <View style={styles.card} key={person.user_id}>
          <Text style={styles.name}>@{person.handle}</Text>
          {person.status === 'friend' ? <Text style={styles.detail}>Friends</Text>
            : person.status === 'outgoing' ? <Text style={styles.detail}>Request sent</Text>
            : <FriendAction label={person.status === 'incoming' ? 'Accept request' : 'Add friend'} primary disabled={busy}
                onPress={() => act(person, person.status === 'incoming' ? 'accept' : 'request')} />}
          <FriendAction label="Block" destructive disabled={busy} onPress={() =>
            Alert.alert(`Block @${person.handle}?`, 'You will stop appearing in each other’s ride recaps.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Block', style: 'destructive', onPress: () => act(person, 'block') },
            ])} />
        </View>
      ))}
    </>
  );
}

export function FriendsPanel({ backRef, requestSocial, onIncomingCount, getRiderRank, renderRankBadge, onSupport, onBack, roomRoutes, onRoomStart, onRoomPlan, roomRideTools, initialRoom, initialTab }) {
  const [handle, setHandle] = useState('');
  const [groupUnread, setGroupUnread] = useState({});
  const unreadWrite = useRef(0);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (AppState.currentState !== 'active') return;
      const version = unreadWrite.current;
      try {
        const counts = await requestSocial('room:unread');
        if (active && version === unreadWrite.current) setGroupUnread(counts);
      } catch {}
    };
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => { active = false; clearInterval(timer); };
  }, [requestSocial]);
  const markGroupRead = useCallback(async (room, message) => {
    const version = ++unreadWrite.current;
    const counts = await requestSocial('room:unread', { room_id: room, through_message: message });
    if (version === unreadWrite.current) setGroupUnread(counts);
  }, [requestSocial]);
  const unreadGroups = Object.values(groupUnread).reduce((total, count) => total + count, 0);
  const [openingRoom, setOpeningRoom] = useState(initialRoom);
  const [tab, setTab] = useState(initialTab ?? 'Friends');
  const [page, setPage] = useState(null);
  const [viewId,viewFriend]=useState(null);
  const [menu, setMenu] = useState(null);
  const [canReviewPhotos, setCanReviewPhotos] = useState(false);
  const [showPhotoQueue, setShowPhotoQueue] = useState(false);
  const [showReportInbox, setShowReportInbox] = useState(false);
  const [rows, setRows] = useState([]);
  const [blocked, setBlocked] = useState([]);
  const [reporting, setReporting] = useState(null);
  const [customReport, setCustomReport] = useState(null);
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
      if (action === 'report') {
        setReporting(null);
        setCustomReport(null);
        setMessage('Report sent for review.');
        return;
      }
      const [next, profiles, blocks] = await Promise.all([
        request.current('list'),
        request.current('cards').catch(() => null),
        request.current('blocks'),
      ]);
      setBlocked(blocks);
      setCards(new Map((profiles ?? []).map((card) => [card.user_id, card])));
      setRows(next);
      onIncomingCount(next.filter(({ status }) => status === 'incoming').length);
      if (action === 'request') {
        setHandle('');
        setPage('Friend requests');
        setMessage('Friend request sent.');
      }
    } catch (error) {
      setMessage(error.message || 'Could not load friends. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, [onIncomingCount]);

  useEffect(() => {
    void change();
    let active = true;
    void request.current('photo:access').then((allowed) => {
      if (active) setCanReviewPhotos(allowed === true);
    }).catch(() => {});
    return () => { active = false; };
  }, [change]);
  const clean = handle.trim().replace(/^@/, '').toLowerCase();
  const canSend = !busy && /^[a-z0-9_]{3,24}$/.test(clean);
  const sendRequest = () => { if (canSend) void change('request', { handle: clean }); };

  const incoming = rows.filter(({ status }) => status === 'incoming').length;
  const visibleRows = rows.filter(({ status }) => (status === 'friend') !== (page === 'Friend requests'));
  const returnToList = () => {
    setPage(null);
    setMessage('');
  };

  const renderGroupMember = (member, onPress, expanded = false) => {
    const friend = rows.find((row) => row.status === 'friend' && row.handle === member.handle);
    const friendCard = friend && cards.get(friend.user_id);
    const card = { ...friendCard, avatar_jpeg: member.avatar_jpeg };
    const rank = friendCard && getRiderRank(friendCard);
    const identity = <RiderIdentity handle={member.handle} card={card} rank={rank} renderRankBadge={renderRankBadge}
      status={!member.accepted ? 'Invited' : expanded && friend ? 'Friend' : null} />;
    if (!onPress) return <><View style={blue.rider}>{identity}</View>{friend&&<Pressable style={ui.action} onPress={()=>viewFriend(friend.user_id)}><Text style={ui.label}>View profile</Text></Pressable>}</>;
    return <Pressable accessibilityRole="button" accessibilityLabel={`View @${member.handle}’s profile`}
      onPress={onPress} style={({ pressed }) => [blue.rider, pressed && { opacity: 0.75 }]}>
      {identity}
      <View style={blue.iconButton} pointerEvents="none" accessible={false}>
        <FriendsIcon name="next" color="#F5F8FC" />
      </View>
    </Pressable>;
  };
  const tabs = !page && (
    <View style={blue.tabs}>
      {['Friends', 'Groups'].map((label) => (
        <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: tab === label }}
          onPress={() => { if (label !== tab) setOpeningRoom(null); setTab(label); setMenu(null); setReporting(null); }}
          style={[blue.tab, tab === label && blue.selectedTab]}>
          <Text style={tab === label ? blue.addText : blue.tabText}>
            {label === 'Groups' && unreadGroups ? `Groups (${unreadGroups})` : label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
  const showGroups = !page && !showReportInbox && !showPhotoQueue && tab === 'Groups';
  const insideRoom = showGroups && Boolean(openingRoom && !openingRoom.invited);
  const roomBack = useRef(null);
  const back = () => {
    Keyboard.dismiss();
    if(viewId)viewFriend(null);
    else if (showGroups && roomBack.current) roomBack.current();
    else if (showGroups && openingRoom) setOpeningRoom(null);
    else if (showReportInbox) setShowReportInbox(false);
    else if (showPhotoQueue) { setShowPhotoQueue(false); void change(); }
    else if (reporting) { setReporting(null); setCustomReport(null); }
    else if (menu) setMenu(null);
    else if (page) returnToList();
    else onBack();
  };
  useNestedBack(backRef, back);
  const viewed=rows.find(row=>row.user_id===viewId&&row.status==='friend');
  const profileOverlay=()=>{
    if(!viewed)return null;
    const card=cards.get(viewId),rank=card&&getRiderRank(card);
    return <View accessibilityViewIsModal style={[StyleSheet.absoluteFill,{backgroundColor:ink.canvas}]}><View style={blue.header}><BackButton onPress={back}/><Text style={blue.title}>Rider profile</Text></View>
      <ScrollView><FriendDashboard row={viewed} rank={rank} request={requestSocial}>
        <View style={blue.rider}><RiderIdentity handle={viewed.handle} card={card} rank={rank} renderRankBadge={renderRankBadge}/></View>
      </FriendDashboard></ScrollView></View>
  }
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={blue.header}>
        <BackButton onPress={back} />
        <Text accessibilityRole="header" numberOfLines={1} style={blue.title}>{insideRoom ? openingRoom.name : showGroups ? 'Groups' : page || 'Friends'}</Text>
        {!showGroups && !page && !showReportInbox && !showPhotoQueue && (
          <Pressable accessibilityRole="button" style={blue.add} onPress={() => {
            setMessage('');
            setPage('Add friend');
          }}>
            <Text style={blue.addText}>{incoming ? `Add friend (${incoming})` : 'Add friend'}</Text>
          </Pressable>
        )}
      </View>
      {showReportInbox ? (
        <ReportInbox requestSocial={requestSocial} onBack={() => setShowReportInbox(false)} />
      ) : showPhotoQueue ? (
        <PhotoModerationPanel requestSocial={requestSocial} onBack={() => { setShowPhotoQueue(false); void change(); }} />
      ) : showGroups ? (
        <View style={{ flex: 1, paddingHorizontal: 16 }}>
          {!insideRoom && tabs}
          <RidingGroups backRef={roomBack} request={requestSocial}
            friends={rows.filter(({ status }) => status === 'friend')} routes={roomRoutes}
            room={openingRoom} renderMember={renderGroupMember} rideTools={roomRideTools} onRoomChange={setOpeningRoom} unread={groupUnread} onRead={markGroupRead} onStart={onRoomStart} onPlan={onRoomPlan} />
        </View>
      ) : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={blue.content}
        refreshControl={!page ? <RefreshControl refreshing={busy} onRefresh={() => change()}
          tintColor={BLUE} colors={[BLUE]} /> : undefined}>
        {message ? <Text accessibilityLiveRegion="polite" style={blue.detail}>{message}</Text> : null}
        {page === 'Add friend' ? (
          <View style={blue.form}>
            <TextInput accessibilityLabel="Friend username" placeholder="Enter @username" placeholderTextColor="#AABACB"
              autoCapitalize="none" autoCorrect={false} maxLength={25} value={handle} onChangeText={setHandle}
              autoFocus returnKeyType="send" onSubmitEditing={sendRequest} style={blue.input} />
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canSend }}
              disabled={!canSend} onPress={sendRequest} style={[blue.add, !canSend && styles.disabled]}>
              <Text style={blue.addText}>Send request</Text>
            </Pressable>
            <FriendAction label={incoming ? `Friend requests (${incoming})` : 'Friend requests'}
              onPress={() => setPage('Friend requests')} />
            <Text style={blue.detail}>Accepted friends can see your profile card and your live pin when you share a ride.</Text>
          </View>
        ) : page === 'Blocked riders' ? (
          <>
            {!blocked.length && <Text style={blue.detail}>No blocked riders.</Text>}
            {blocked.map((row) => (
              <View key={row.user_id} style={blue.rider}>
                <Text style={[blue.name, blue.identity]}>@{row.handle}</Text>
                <FriendAction label="Unblock" disabled={busy} onPress={() => change('unblock', { user_id: row.user_id })} />
              </View>
            ))}
          </>
        ) : (
          <>
            {tabs}
            {!busy && !visibleRows.length && <Text style={blue.detail}>
              {page ? 'No friend requests.' : 'No friends yet.'}
            </Text>}
            {visibleRows.map((row) => {
              const accepted = row.status === 'friend';
              const card = accepted ? cards.get(row.user_id) : null;
              const rank = card && getRiderRank(card);
              const name = card?.display_name || `@${row.handle}`;
              return (
                <View key={row.user_id} style={blue.riderGroup}>
                  <View style={blue.rider}>
                    <Pressable accessibilityRole="button" accessibilityLabel={'View '+name} disabled={!accepted} onPress={()=>viewFriend(row.user_id)} style={{flex:1,flexDirection:'row',alignItems:'center',gap:10}}>
                    <RiderIdentity handle={row.handle} card={card} rank={rank} renderRankBadge={renderRankBadge}
                      status={accepted ? null : row.status === 'incoming' ? 'Friend request' : 'Request sent'} /></Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${name}`}
                      accessibilityState={{ expanded: menu === row.user_id }} style={blue.iconButton}
                      onPress={() => setMenu(menu === row.user_id ? null : row.user_id)}>
                      <FriendsIcon name="more" color="#F5F8FC" />
                    </Pressable>
                  </View>
                  {(row.status === 'incoming' || menu === row.user_id) && (
                    <View style={styles.actions}>
                      {row.status === 'incoming' && <FriendAction label="Accept" disabled={busy}
                        onPress={() => change('accept', { user_id: row.user_id })} />}
                      {menu === row.user_id && <>
                        <FriendAction destructive label={accepted ? 'Remove' : row.status === 'incoming' ? 'Decline' : 'Cancel request'}
                          disabled={busy} onPress={() => change('remove', { user_id: row.user_id })} />
                        <FriendAction label="Report" disabled={busy} onPress={() => {
                          setReporting(row.user_id);
                          setCustomReport(null);
                          setMenu(null);
                        }} />
                        <FriendAction destructive label="Block" disabled={busy} onPress={() => {
                          Alert.alert(`Block @${row.handle}?`, 'This removes the connection. You can unblock them under Blocked riders.', [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Block', style: 'destructive', onPress: () => change('block', { user_id: row.user_id }) },
                          ]);
                        }} />
                      </>}
                    </View>
                  )}
                    {reporting === row.user_id && (
                      <View style={styles.card}>
                        <Text style={styles.name}>Why are you reporting this rider?</Text>
                        <View style={styles.actions}>
                          {[['harassment', 'Harassment'], ['profile', 'Offensive profile'], ['spam', 'Spam']]
                            .map(([reason, label]) => (
                              <FriendAction key={reason} label={label} disabled={busy}
                                onPress={() => change('report', { user_id: row.user_id, reason })} />
                            ))}
                          <FriendAction label="Other" disabled={busy || customReport !== null} onPress={() => setCustomReport('')} />
                          <FriendAction label="Cancel" disabled={busy} onPress={() => { setReporting(null); setCustomReport(null); }} />
                        </View>
                        {customReport !== null && <>
                          <Text style={styles.detail}>Describe what happened. Your message is sent privately for review.</Text>
                          <TextInput accessibilityLabel="Report details" placeholder="What happened?" placeholderTextColor="#d4c6d9"
                            multiline maxLength={500} editable={!busy} value={customReport} onChangeText={setCustomReport}
                            style={[styles.input, styles.reportInput]} />
                          <FriendAction label="Send report" primary disabled={busy || !customReport.trim()}
                            onPress={() => change('report', { user_id: row.user_id, reason: 'other', details: customReport.trim() })} />
                        </>}
                      </View>
                    )}
                  </View>
                );
              })}
            {!page && <View style={blue.links}>
              <FriendsLink icon="blocked" label="Blocked riders" onPress={() => { setMessage(''); setPage('Blocked riders'); }} />
              {onSupport && <FriendsLink icon="support" label="Contact support" onPress={onSupport} />}
              {canReviewPhotos && <FriendsLink icon="support" label="Report inbox" onPress={() => setShowReportInbox(true)} />}
              {canReviewPhotos && <FriendsLink icon="support" label="Review profile photos" onPress={() => setShowPhotoQueue(true)} />}
            </View>}
          </>
        )}
      </ScrollView>}
      {profileOverlay()}
    </KeyboardAvoidingView>
  );
}

function RiderIdentity({ handle, card, rank, renderRankBadge, status }) {
  const handleLabel = `@${handle}`;
  return <>
    <View style={blue.avatar} accessible={false}>
      {card?.avatar_jpeg ? <Image source={{ uri: `data:image/jpeg;base64,${card.avatar_jpeg}` }}
        style={StyleSheet.absoluteFill} /> : <Text style={blue.name}>{Array.from(card?.display_name || handle)[0]?.toUpperCase()}</Text>}
    </View>
    <View style={blue.identity}>
      <Text style={blue.name} numberOfLines={2}>{card?.display_name || handleLabel}</Text>
      {card?.display_name && <Text style={blue.detail} numberOfLines={1}>{handleLabel}</Text>}
      {rank && <Text style={blue.detail}>
        {rank.name}{Number.isInteger(card.xp) && card.xp >= 0 ? ` · ${card.xp.toLocaleString()} sections` : ''}
      </Text>}
      {status && <Text style={blue.detail}>{status}</Text>}
    </View>
    {rank && renderRankBadge(rank)}
  </>;
}

const BLUE = ink.navigation;

function FriendsIcon({ name, color = BLUE }) {
  const paths = {
    back: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    blocked: 'M5 5l14 14',
    support: 'M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01',
  };
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" accessible={false}>
      {(name === 'blocked' || name === 'support') && <Circle cx={12} cy={12} r={10} fill="none" stroke={color} strokeWidth={1.8} />}
      {name === 'more' ? [5, 12, 19].map((x) => <Circle key={x} cx={x} cy={12} r={1.7} fill={color} />)
        : <Path d={paths[name]} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  );
}

function FriendsLink({ icon, label, onPress }) {
  return (
    <Pressable accessibilityRole="button" style={blue.link} onPress={onPress}>
      <FriendsIcon name={icon} />
      <Text style={blue.linkText}>{label}</Text>
      <FriendsIcon name="next" color="#F5F8FC" />
    </Pressable>
  );
}

const blue = StyleSheet.create({
  header: ui.header,
  title: { ...ui.heading, flex: 1 },
  iconButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  add: { backgroundColor: ink.primary, borderRadius: 16, minHeight: 44, paddingHorizontal: 18, paddingVertical: 10,
    justifyContent: 'center', alignItems: 'center' },
  addText: { color: '#031018', fontSize: 16, fontWeight: '800', textAlign: 'center' },
  content: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 24, gap: 12 },
  tabs: { flexDirection: 'row', backgroundColor: ink.card, padding: 2, marginBottom: 14,
    borderColor: '#384553', borderWidth: 1, borderRadius: 13 },
  tab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', padding: 6, borderRadius: 10 },
  selectedTab: { backgroundColor: BLUE },
  tabText: { color: '#EDF5FF', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  riderGroup: { gap: 8 },
  rider: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingLeft: 12,
    paddingRight: 2, backgroundColor: ink.card, borderRadius: 16, minHeight: 86 },
  avatar: { width: 58, height: 58, borderRadius: 29, borderWidth: 1, borderColor: '#54616E',
    overflow: 'hidden', backgroundColor: '#24303E', justifyContent: 'center', alignItems: 'center' },
  identity: { flex: 1, gap: 2 },
  name: { color: '#F5F8FC', fontSize: 19, fontWeight: '800' },
  detail: { color: '#D4DFEB', fontSize: 13 },
  links: { marginTop: 12 },
  link: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#465463', minHeight: 54, paddingHorizontal: 8, gap: 14 },
  linkText: { color: '#F5F8FC', fontSize: 16, fontWeight: '600', flex: 1 },
  form: { gap: 12 },
  input: { backgroundColor: ink.card, borderColor: '#465463', borderWidth: 1, borderRadius: 12,
    minHeight: 48, color: '#F5F8FC', padding: 12, fontSize: 16 },
});

function ReportInbox({ requestSocial, onBack }) {
  const [reports, setReports] = useState([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const request = useRef(requestSocial);
  request.current = requestSocial;

  const refresh = useCallback(async (reportId) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (reportId) {
        const resolved = await request.current('reportReview:resolve', { report_id: reportId });
        setReports((current) => current.filter(({ id }) => id !== reportId));
        setMessage(resolved ? 'Report marked resolved.' : 'This report was already resolved.');
      }
      setReports(await request.current('reportReview:queue'));
    } catch (error) {
      setMessage(error.message || 'Could not load reports. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const labels = { harassment: 'Harassment', profile: 'Offensive profile', spam: 'Spam', other: 'Other' };
  return (
    <ScrollView contentContainerStyle={styles.list}>
      <Text accessibilityRole="header" style={styles.profileName}>Report inbox</Text>
      {message ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text> : null}
      {!busy && !reports.length && !message && <Text style={styles.detail}>No reports waiting for review.</Text>}
      {reports.map((report) => (
        <View key={report.id} style={styles.card}>
          <Text style={styles.name}>@{report.reported_handle}</Text>
          <Text style={styles.detail}>{labels[report.reason] ?? report.reason} · {new Date(report.created_at).toLocaleString()}</Text>
          {report.details ? <Text selectable style={styles.detail}>{report.details}</Text> : null}
          <FriendAction label="Mark resolved" disabled={busy} onPress={() => refresh(report.id)} />
        </View>
      ))}
      <FriendAction label={busy ? 'Working…' : 'Refresh reports'} disabled={busy} onPress={() => refresh()} />
    </ScrollView>
  );
}

function PhotoModerationPanel({ requestSocial, onBack }) {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const request = useRef(requestSocial);
  request.current = requestSocial;
  const review = useCallback(async (action, row) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (action) {
        const saved = await request.current(`photo:${action}`, { user_id: row.user_id, revision: row.revision });
        if (!saved) setMessage('This photo changed or has already been reviewed.');
      }
      setRows(await request.current('photo:queue'));
    } catch (error) {
      setMessage(error.message || 'Could not load the photo queue.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => { void review(); }, [review]);
  return (
    <ScrollView contentContainerStyle={styles.list}>
      <Text accessibilityRole="header" style={styles.profileName}>Profile photo review</Text>
      {message ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text> : null}
      {!busy && !rows.length && !message && <Text style={styles.detail}>No photos waiting for review.</Text>}
      {rows.map((row) => (
        <View key={row.revision} style={styles.card}>
          <Text style={styles.name}>@{row.handle}</Text>
          <Image source={{ uri: `data:image/jpeg;base64,${row.avatar_jpeg}` }} style={styles.reviewPhoto}
            resizeMode="contain" accessibilityLabel={`Pending photo for @${row.handle}`} />
          <View style={styles.actions}>
            <FriendAction label="Approve" disabled={busy} onPress={() => review('approve', row)} />
            <FriendAction label="Reject" destructive disabled={busy} onPress={() => review('reject', row)} />
          </View>
        </View>
      ))}
      <FriendAction label={busy ? 'Working…' : 'Refresh queue'} disabled={busy} onPress={() => review()} />
    </ScrollView>
  );
}

function FriendAction({ label, disabled, onPress, destructive, primary }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, primary && (disabled ? styles.primaryDisabled : styles.primary), disabled && !primary && styles.disabled]}>
      <Text style={[styles.name, primary && !disabled && styles.primaryText, destructive && styles.destructive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  reviewPhoto: { width: 160, height: 160, alignSelf: 'center', borderRadius: 12, backgroundColor: ink.card },
  list: { padding: 16, gap: 12 },
  card: { backgroundColor: 'rgba(45,35,56,0.64)', padding: 14, borderRadius: 20, gap: 10,
    borderWidth: 1, borderColor: 'rgba(235,215,255,0.22)' },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  identityCopy: { flex: 1, gap: 3 },
  profileName: { color: '#fff', fontSize: 18, fontWeight: '800' },
  detail: { color: '#ddd4e0', fontSize: 14 },
  name: { color: '#fff', fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: ink.card, color: '#fff', borderRadius: 12, padding: 12, fontSize: 16,
    minHeight: 48, borderWidth: 1, borderColor: '#b49ab8' },
  reportInput: { minHeight: 96, textAlignVertical: 'top' },
  primary: { backgroundColor: '#ff8bd0' },
  primaryText: { color: '#281125' },
  primaryDisabled: { backgroundColor: '#624963' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  button: { backgroundColor: 'rgba(100,72,105,0.45)', alignSelf: 'flex-start', padding: 12, borderRadius: 12, minHeight: 44 },
  destructive: { color: '#ff7b85' },
  disabled: { opacity: 0.5 },
});
