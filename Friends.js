import RiderAvatar from './RiderAvatar';
import { pinPhotos, roomMemberCard } from './mapRiders';
import {visiblePoll} from './polling';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {Activity} from './Activity';
import { friendPin } from './friendPin';
import {FriendDashboard} from './ProfileHighlights';
import { ui, ink, BackButton, useNestedBack } from './Design';
import { RidingGroups, RoomChat } from './RidingGroups';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

export function useFriendSharing(accountId, riding, location, requestSocial, encountersEnabled, rideStartedAt) {
  const enabled = Boolean(accountId);
  // Remember only the confirmation preference. The pin always starts off.
  const promptKey = accountId ? 'joyryde.skipFriendPrompt:v1:' + accountId : null;
  const [skippedKey, setSkippedKey] = useState(null);
  const skipPrompt = enabled && skippedKey === promptKey;
  const promptVersion = useRef(0);
  useEffect(() => {
    if (!promptKey) return;
    const version = ++promptVersion.current;
    AsyncStorage.getItem(promptKey).then(value => {
      if (version === promptVersion.current) setSkippedKey(value === 'yes' ? promptKey : null);
    }).catch(() => {});
    return () => { promptVersion.current++; };
  }, [promptKey]);
  const remember = skip => {
    const version = ++promptVersion.current;
    setSkippedKey(skip ? promptKey : null);
    const write = skip ? AsyncStorage.setItem(promptKey, 'yes') : AsyncStorage.removeItem(promptKey);
    write.catch(() => {
      if (version !== promptVersion.current) return;
      setSkippedKey(null);
      Alert.alert('Couldn’t save confirmation preference', 'You’ll be asked this session. Check Settings next time you open JOYRYDE.');
    });
  };
  const [state, setState] = useState('off');
  const [pins, setPins] = useState([]);
  const request = useRef(requestSocial);
  request.current = requestSocial;
  const [pin] = useState(() => friendPin({
    location, active: () => AppState.currentState === 'active',
    request: (...args) => request.current(...args), status: setState,
  }));
  const sharing = state !== 'off';
  const currentRide = useRef(null);
  currentRide.current = riding ? rideStartedAt.current : null;
  useEffect(() => {
    if (!riding && sharing) pin.stop();
  }, [riding, sharing, pin]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let reading = false;
    let foregroundVersion = 0;
    const photos = pinPhotos();
    const tick = async () => {
      if (AppState.currentState !== 'active') return;
      if (reading) return;
      reading = true;
      const started = Date.now();
      const version = foregroundVersion;
      try {
        const rows = await request.current('pins', { map_badges: photos.versions() });
        if (active && version === foregroundVersion && AppState.currentState === 'active') {
          setPins(photos.resolve(rows).map((pin) => ({ ...pin, expires: started + pin.ttl_ms }))
            .filter((pin) => pin.expires > Date.now()));
        }
      } catch {
        if (active && version === foregroundVersion) { photos.clear(); setPins([]); }
      } finally {
        reading = false;
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      foregroundVersion += 1;
      if (state !== 'active') {
        photos.clear();
        if (state !== 'inactive') pin.stop();
        else void pin.tick();
        setPins([]);
      } else {
        void pin.tick();
        void tick();
      }
    });
    void tick();
    const poll = setInterval(tick, 5000);
    const expiry = setInterval(() => {
      void pin.tick();
      setPins((previous) => previous.some((pin) => pin.expires <= Date.now())
        ? previous.filter((pin) => pin.expires > Date.now()) : previous);
    }, 1000);
    return () => {
      active = false;
      subscription.remove();
      clearInterval(poll);
      clearInterval(expiry);
      pin.stop();
    };
  }, [enabled, pin]);

  // Keep consent writes ordered across effect cleanups. A late disable for
  // this pin must finish before a subsequent opt-in can start matching.
  const encounterWrites = useRef(Promise.resolve());
  const [matching, setMatching] = useState('connecting');
  const ride = currentRide.current;
  const encounterShare = enabled && ride && encountersEnabled ? pin.id : null;
  const encounterState = !enabled || !ride || !encountersEnabled ? 'off'
    : !sharing ? 'paused' : location.blocked ? location.reason || 'zone'
    : state === 'live' ? matching : state;
  useEffect(() => {
    if (!encounterShare) { setMatching('connecting'); return; }
    const args = { ride, share_id: encounterShare };
    let active = true, busy = false, authorised = false, attempted = false;
    let lastTimestamp = 0;
    const current = () => active && currentRide.current === ride && pin.id === encounterShare &&
      AppState.currentState === 'active' && !location.blocked;
    const write = (allow) => {
      const queued = encounterWrites.current.then(() => {
        if (allow && !current()) return false;
        return request.current(allow ? 'encounter:enable' : 'encounter:disable', args);
      }).catch(() => false);
      encounterWrites.current = queued;
      return queued;
    };
    const freshFix = () => {
      const fix = location.current;
      const age = Date.now() - fix?.timestamp;
      return fix && fix.timestamp >= ride && age >= -1000 && age <= 2500 &&
        fix.accuracy >= 1 && fix.accuracy <= 20 ? fix : null;
    };
    const sample = async () => {
      if (!current()) return;
      if (!freshFix()) { setMatching('gps'); return; }
      if (busy) return;
      busy = true;
      try {
        if (!authorised) {
          attempted = true;
          authorised = await write(true);
          if (!current()) return;
          if (!authorised) { setMatching('retry'); return; }
        }
        // A slow opt-in can outlive the original fix. Use only a fresh,
        // permitted foreground position for this ride and current pin.
        const fix = freshFix();
        if (!fix) { setMatching('gps'); return; }
        if (fix.timestamp <= lastTimestamp) return;
        const [lon, lat] = fix.point;
        lastTimestamp = fix.timestamp;
        const accepted = await request.current('encounter:sample', {
          ...args, lon, lat, accuracy: fix.accuracy, timestamp: Math.round(fix.timestamp),
        });
        if (!current()) return;
        if (!accepted) authorised = false;
        setMatching(!freshFix() ? 'gps' : accepted ? 'matching' : 'retry');
      } catch {
        // A rejected session or lost response needs a new acknowledgement.
        authorised = false;
        if (current()) setMatching('retry');
      } finally {
        busy = false;
      }
    };
    setMatching('connecting');
    void sample();
    const timer = setInterval(sample, 1000);
    return () => {
      active = false;
      clearInterval(timer);
      if (attempted) void write(false);
    };
  }, [encounterShare, ride, location, pin]);

  const toggle = () => {
    if (!enabled) return;
    if (state !== 'off') return pin.stop();
    const ride = currentRide.current;
    if (!ride) return;
    const version = pin.revision;
    const enable = (skip = false) => {
      if (version !== pin.revision || currentRide.current !== ride || AppState.currentState !== 'active') return;
      if (skip) remember(true);
      pin.enable(ride);
    };
    if (skipPrompt) return enable();
    const encounterNote = encountersEnabled ? ' Nearby opted-in riders may see your username in their recap.' : '';
    Alert.alert('Share your location with friends?',
      'Friends can see your live pin outside privacy zones. Sharing pauses inside a zone and resumes when you leave. Turning Ghost Mode back on, ending the ride, locking your phone or switching apps stops sharing.' + encounterNote + '\n\nYou still choose when to share each ride.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes', onPress: () => enable() },
      { text: 'Yes, don’t ask again', onPress: () => enable(true) },
    ]);
  };
  return { pins, sharing, state, encounterState, skipPrompt, restorePrompt: () => remember(false), paused: sharing && state !== 'live',
    starting: state === 'connecting', toggle, stop: pin.stop, checkPin: pin.tick };
}

export function RideEncounters({ ride, requestSocial, compact = false, fresh = false }) {
  const [people, setPeople] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const version = useRef(0);
  const justFinished = useRef(fresh);
  const refresh = useCallback(async () => {
    const ticket = ++version.current;
    try {
      const rows = await requestSocial('encounter:list', { ride });
      if (ticket !== version.current) return;
      setPeople(rows);
      setError('');
    } catch (err) {
      if (ticket === version.current && !compact) setError(err.message);
    }
  }, [ride, requestSocial, compact]);
  useEffect(() => {
    // Give a just-finished ride one more read for late matches. A user
    // action supersedes every older list request, especially after blocking.
    let timer, active = true;
    const load = async () => {
      if (pending.current || AppState.currentState !== 'active') return;
      await refresh();
      if (!active || !compact || !justFinished.current) return;
      const ticket = version.current;
      timer = setTimeout(() => {
        if (ticket === version.current && !pending.current && AppState.currentState === 'active') void refresh();
      }, 3500);
    };
    void load();
    return () => { active = false; clearTimeout(timer); version.current++; };
  }, [refresh, compact]);

  const act = async (person, action) => {
    if (pending.current) return;
    pending.current = true;
    version.current++;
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
  if (!people.length && (compact || !error)) return null;
  const preview = people.slice(0,2).map(person => '@' + person.handle).join(' · ');
  return (
    <>
      {compact ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
          style={[ui.card, styles.identity]} onPress={() => setExpanded(open => !open)}>
          <View style={styles.identityCopy}>
            <Text style={styles.name}>Rider encounters · {people.length}</Text>
            <Text style={ui.detail} numberOfLines={1}>{preview}{people.length > 2 ? ' +' + (people.length - 2) : ''}</Text>
          </View>
          <Text style={[ui.title,{color:ink.navigation}]}>{expanded ? '⌃' : '⌄'}</Text>
        </Pressable>
      ) : <Text accessibilityRole="header" style={styles.profileName}>Riders you crossed paths with</Text>}
      {error && <Text accessibilityLiveRegion="polite" style={styles.detail}>{error}</Text>}
      {(!compact || expanded) && people.map((person) => (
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

export function FriendsPanel({ accountId, ownLevel, onDirectCount, backRef, requestSocial, onFriendRows, requestHandle, friendQuest, getRiderRank, renderRankBadge, onSupport, onBack, roomRoutes, onRoomStart, onRoomPlan, roomRideTools, initialRoom, initialTab }) {
  const [handle, setHandle] = useState('');
  const [groupUnread, setGroupUnread] = useState({});
  const unreadWrite = useRef(0);
  const markGroupRead = useCallback(async (room, message) => {
    const version = ++unreadWrite.current;
    const counts = await requestSocial('room:unread', { room_id: room, through_message: message });
    if (version === unreadWrite.current) setGroupUnread(counts);
  }, [requestSocial]);
  const unreadGroups = Object.values(groupUnread).reduce((total, count) => total + count, 0);
  const [openingRoom, setOpeningRoom] = useState(initialRoom?.direct ? null : initialRoom);
  const [sharingInvite, setSharingInvite] = useState(false);
  async function shareInvite() {
    if (sharingInvite) return;
    setSharingInvite(true);
    try {
      const row = await requestHandle();
      if (!row?.handle) {
        Alert.alert('Choose a username first', 'Set your username in Profile so friends can find you.');
        return;
      }
      await Share.share({message:'Ride with me on JOYRYDE! Open Friends → Add friend and search for @'+row.handle+'.'});
    } catch {
      Alert.alert('Could not share invite', 'Check your connection and try again.');
    } finally {
      setSharingInvite(false);
    }
  }
  const [tab, setTab] = useState(initialTab ?? 'Friends');
  const [peer,openPeer]=useState(initialRoom?.direct ? initialRoom.id : null);
  const [inbox,setInbox]=useState({});
  const syncVersion=useRef(0);
  const refreshDirect=useCallback(async()=>{
    if(AppState.currentState!=='active')return;
    const version=++syncVersion.current;
    try{
      const next=await requestSocial('dm:inbox');
      if(version===syncVersion.current)setInbox(next);
    }catch{return false}
  },[requestSocial]);
  const directCount=Object.values(inbox).reduce((n,v)=>n+v.unread,0);
  useEffect(()=>{onDirectCount?.(directCount)},[directCount,onDirectCount]);
  useEffect(()=>{
    if(peer||tab==='Groups')return;
    let alive=true,stop;
    const poll=visiblePoll(AppState,refreshDirect,()=>30000);
    requestSocial('watchInbox',{refresh:poll.refresh,connected:()=>{}}).then(fn=>{
      if(alive)stop=fn;else fn?.()
    }).catch(()=>{});
    return()=>{alive=false;syncVersion.current++;poll.stop();stop?.()};
  },[refreshDirect,peer,requestSocial,tab]);
  const markDirectRead=useCallback(async(id,message)=>{
    await requestSocial('dm:read',{peer:id,message});
    await refreshDirect();
  },[requestSocial,refreshDirect]);
  const [page, setPage] = useState(null);
  const [viewId,viewFriend]=useState(null);
  useEffect(() => {
    if(peer||viewId||openingRoom)return;
    let active = true;
    const refresh = async () => {
      if (AppState.currentState !== 'active') return;
      const version = unreadWrite.current;
      try {
        const counts = await requestSocial('room:unread');
        if (active && version === unreadWrite.current) setGroupUnread(counts);
      } catch {return false}
    };
    const poll=visiblePoll(AppState,refresh,()=>20000);
    return () => {active=false;poll.stop()};
  }, [requestSocial,peer,viewId,openingRoom]);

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
      // A failed card refresh must not strip ranks or keep a removed friend's card.
      const accepted = new Set(next.filter(row => row.status === 'friend').map(row => row.user_id));
      setCards(previous => new Map((profiles ?? [...previous.values()])
        .filter(card => accepted.has(card.user_id)).map(card => [card.user_id, card])));
      setRows(next);
      onFriendRows(next);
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
  }, [onFriendRows]);

  useEffect(() => {
    void change();
    let active = true;
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') void change();
    });
    void request.current('photo:access').then((allowed) => {
      if (active) setCanReviewPhotos(allowed === true);
    }).catch(() => {});
    return () => { active = false; resume.remove(); };
  }, [change]);
  const clean = handle.trim().replace(/^@/, '').toLowerCase();
  const canSend = !busy && /^[a-z0-9_]{3,24}$/.test(clean);
  const sendRequest = () => { if (canSend) void change('request', { handle: clean }); };

  const incoming = rows.filter(({ status }) => status === 'incoming').length;
  const directFriend=rows.find(r=>r.user_id===peer&&r.status==='friend');
  const startChat=id=>{
    Keyboard.dismiss();setMenu(null);setReporting(null);setPage(null);viewFriend(null);
    setOpeningRoom(null);setTab('Friends');openPeer(id);
  };
  const closeUnavailable=()=>{
    setRows(old=>old.filter(r=>r.user_id!==peer));viewFriend(null);openPeer(null);void change();
    Alert.alert('Conversation unavailable','Only current friends can message each other.');
  };
  const visibleRows = rows.filter(({ status }) => (status === 'friend') !== (page === 'Friend requests'))
    .sort((a,b)=>(inbox[b.user_id]?.id||0)-(inbox[a.user_id]?.id||0));
  const returnToList = () => {
    setPage(null);
    setMessage('');
  };

  const renderGroupMember = (member, onPress, expanded = false) => {
    const friend = rows.find((row) => row.status === 'friend' && row.handle === member.handle);
    const friendCard = friend && cards.get(friend.user_id);
    const card = roomMemberCard(member, ownLevel, friendCard);
    const rank = getRiderRank(card);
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
      {['Friends', 'Groups', 'Activity'].map((label) => (
        <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: tab === label }}
          onPress={() => { if (label !== tab) setOpeningRoom(null); setTab(label); setMenu(null); setReporting(null); }}
          style={[blue.tab, tab === label && blue.selectedTab]}>
          <Text style={tab === label ? blue.addText : blue.tabText}>
            {label==='Friends' && directCount ? 'Friends ('+directCount+')' : label === 'Groups' && unreadGroups ? `Groups (${unreadGroups})` : label}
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
    else if(peer)openPeer(null);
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
      </FriendDashboard>
      {peer!==viewId&&<Pressable accessibilityRole="button" style={[ui.action,{margin:16}]} onPress={()=>startChat(viewId)}>
        <Text style={[ui.label,{color:BLUE}]}>Message @{viewed.handle}</Text>
      </Pressable>}
      </ScrollView></View>
  }
  if(peer){
    const card=cards.get(peer);
    return <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':undefined}>
      <View style={blue.header}>
        <BackButton onPress={back}/>
        <Pressable disabled={!directFriend} style={{flex:1}} onPress={()=>viewFriend(peer)}>
          <Text accessibilityRole="header" numberOfLines={1} style={ui.title}>{directFriend?'@'+directFriend.handle:'Messages'}</Text>
        </Pressable>
      </View>
      <View style={{flex:1,paddingHorizontal:14}}>
        {directFriend?<RoomChat accountId={accountId} key={peer} direct roomId={peer} active={!viewId} request={requestSocial}
          onUnavailable={closeUnavailable} profiles={[{...card,accepted:true,handle:directFriend.handle}]}
          onProfile={()=>viewFriend(peer)} unread={inbox[peer]?.unread} onRead={markDirectRead}/>
          :<Text style={ui.detail}>{busy?'Opening messages…':message||'This friend is unavailable.'}</Text>}
      </View>
      {profileOverlay()}
    </KeyboardAvoidingView>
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
      ) : tab === "Activity" && !page ? (
        <View style={{flex:1,paddingHorizontal:16}}>{tabs}<Activity request={requestSocial} open={r=>{setOpeningRoom(r);setTab("Groups")}}/></View>
      ) : showGroups ? (
        <View style={{ flex: 1, paddingHorizontal: 16 }}>
          {!insideRoom && tabs}
          <RidingGroups accountId={accountId} ownLevel={ownLevel} backRef={roomBack} request={requestSocial}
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
            {friendQuest && <Text style={blue.detail}>{friendQuest[0]} · {friendQuest[2]}/{friendQuest[3]} friends · <Text style={{color:getRiderRank({rank_level:ownLevel})?.color}}>+{friendQuest[4]} XP</Text></Text>}
            <FriendAction label={sharingInvite?'Preparing…':'Share my username'} disabled={sharingInvite} onPress={shareInvite}/>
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
                  {accepted&&<Pressable accessibilityRole="button" accessibilityLabel={'Message '+name+(inbox[row.user_id]?.unread?', '+inbox[row.user_id].unread+' unread':'')}
                    onPress={()=>startChat(row.user_id)} style={({pressed})=>[blue.chat,pressed&&{opacity:.65}]}>
                    <FriendsIcon name="chat"/>
                    <Text numberOfLines={1} style={{flex:1,fontSize:15,color:inbox[row.user_id]?ink.text:BLUE,fontWeight:inbox[row.user_id]?.unread?'700':'500'}}>
                      {inbox[row.user_id]?(inbox[row.user_id].mine?'You · ':'')+inbox[row.user_id].body:'Message'}
                    </Text>
                    {inbox[row.user_id]?.unread>0?<Text style={blue.badge}>{inbox[row.user_id].unread>99?'99+':inbox[row.user_id].unread}</Text>:<FriendsIcon name="next"/>}
                  </Pressable>}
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
    <RiderAvatar rider={{ ...card, handle }} rank={rank} size={58} />
    <View style={blue.identity}>
      <Text style={blue.name} numberOfLines={2}>{card?.display_name || handleLabel}</Text>
      {card?.display_name && <Text style={blue.detail} numberOfLines={1}>{handleLabel}</Text>}
      {rank && <Text style={[blue.detail, { color: rank.color }]}>
        {rank.name}{Number.isInteger(rank.xp) ? ` · ${rank.xp.toLocaleString()} XP` : ''}
      </Text>}
      {status && <Text style={blue.detail}>{status}</Text>}
    </View>
    {rank && renderRankBadge(rank)}
  </>;
}

const BLUE = ink.navigation;

function FriendsIcon({ name, color = BLUE }) {
  const paths = {
    chat: 'M21 11a9 8 0 0 1-9 8c-1.5 0-3-.3-4.2-.9L3 20l1.5-4.5A9 8 0 1 1 21 11Z M8 10h8 M8 14h5',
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
  chat:{flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:14,minHeight:46,borderRadius:14,backgroundColor:'#16252F'},
  badge:{overflow:'hidden',borderRadius:12,backgroundColor:BLUE,color:ink.canvas,fontWeight:'800',paddingHorizontal:7,lineHeight:23,minWidth:23,textAlign:'center'},
  riderGroup: { gap: 4 },
  rider: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingLeft: 12,
    paddingRight: 2, backgroundColor: ink.card, borderRadius: 16, minHeight: 86 },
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
  const [item,setItem] = useState(null);
  const [reports, setReports] = useState([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const request = useRef(requestSocial);
  request.current = requestSocial;

  const refresh = useCallback(async (reportId,action='resolve') => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (reportId) {
        const resolved = await request.current('reportReview:'+action, { report_id: reportId });
        setItem(null);
        if (action==='inspect') {
          if(resolved?.body) setItem({id:reportId,...resolved});
          else setMessage('The reported item is no longer available.');
          return;
        }
        setReports((current) => current.filter(({ id }) => id !== reportId));
        setMessage(resolved ? (action==='remove'?'Content removed.':'Report marked resolved.') : 'Item no longer available.');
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
          {report.item_kind && (item?.id===report.id ? <>
            <Text selectable style={styles.detail}>{item.body}</Text>
            {item.photo && <Image accessibilityLabel="Reported attachment" resizeMode="contain"
              source={{uri:'data:image/jpeg;base64,'+item.photo}} style={{height:240,width:'100%'}}/>}
            <FriendAction label="Remove content" disabled={busy} onPress={()=>Alert.alert('Remove reported content?',
              report.item_kind==='post'?'This also removes replies to the post.':'This removes the item for everyone.',[
              {text:'Cancel',style:'cancel'},{text:'Remove',style:'destructive',onPress:()=>refresh(report.id,'remove')}])}/>
            <FriendAction label="Close preview" onPress={()=>setItem(null)}/>
          </> : <FriendAction label="Review content" disabled={busy} onPress={()=>refresh(report.id,'inspect')}/>)}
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
