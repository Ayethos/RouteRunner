import RiderAvatar from './RiderAvatar';
import { cardRank, pinPhotos } from './mapRiders';
import {AccessibilityInfo, useWindowDimensions} from 'react-native';
import {visiblePoll} from './polling';
import {display} from './display';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {threadKey,cacheItem,readCache,loadThread,mergeRows,readThrough,clearThread} from './chatState';
import {groupRoutePost, underway as rideUnderway} from './rideFlow';
import {refreshReminders} from './Activity';
import {useSummaries} from './Inbox';
import {GroupSettings,Photo,SwipeReply,Results,toolsFor,pickImage} from './GroupTools';
import { ui, ink, StateCard, feedback, useNestedBack } from './Design';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { Alert, AppState, FlatList, Image, Keyboard, ScrollView, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

function SharedStop({x,y,label}){
 const [address,set]=useState(''),[busy,wait]=useState(false);
 const resolve=async()=>{
   wait(true);
   try{
     const [p]=await Location.reverseGeocodeAsync({longitude:x,latitude:y});
     const result=p&&[p.name,p.street,p.district,p.city,p.region].filter(Boolean);
     if(!result?.length)throw Error();
     set([...new Set(result)].join(', '));
   }catch{Alert.alert('Address unavailable','Check location permission and your connection. The coordinates are still available.')}
   finally{wait(false)}
 };
 return <View style={{flex:1}}>
   <Text selectable style={[styles.note,{color:ink.text}]}>{address||label||y.toFixed(5)+', '+x.toFixed(5)}</Text>
   {!address&&<Pressable style={{minHeight:44,justifyContent:'center'}} disabled={busy} onPress={resolve}><Text style={{color:ink.navigation}}>{busy?'Checking…':'Look up address'}</Text></Pressable>}
 </View>
}
function Timeline({route,meetup,departure,started}) {
  const [now,tick]=useState(Date.now);
  useEffect(()=>{if(started)return;const t=setInterval(()=>tick(Date.now()),15000);return()=>clearInterval(t)},[started]);
  const left=Math.ceil((Date.parse(departure)-now)/60000);
  const stops=route.waypoints?.length?route.waypoints:[route.lines[0][0],route.lines.at(-1).at(-1)];
  return <View style={{gap:8}}>
    {!started && left > 0 && <Text style={styles.text}>{when(departure)}</Text>}
    {!started&&left>0&&left<=1440&&<Text style={styles.eyebrow}>Departs in {left>=60?Math.floor(left/60)+'h ':''}{left%60} min</Text>}
    {stops.map(([x,y],i)=>{
      const last=i===stops.length-1;
      const back=last&&Math.abs(x-stops[0][0])+Math.abs(y-stops[0][1])<.00001;
      const name=i===0?meetup:back?'Back at meetup':route.waypointLabels?.[i]||y.toFixed(5)+', '+x.toFixed(5);
      return <View key={i} style={{flexDirection:'row',gap:8}}>
        <Text style={{width:68,fontWeight:'800',color:last?ink.primary:ink.navigation}}>{last?'Finish':i?'Stop '+i:'Meetup'}</Text>
        {i>0&&!back?<SharedStop key={x+','+y} x={x} y={y} label={route.waypointLabels?.[i]}/>:<Text selectable style={[styles.note,{flex:1,color:ink.text}]}>{name}</Text>}
      </View>
    })}
  </View>
}
function routeSummary(route) {
  return [
    route.meters > 0 && display.distance(route.meters),
    route.seconds > 0 && '~' + Math.ceil(route.seconds / 60) + ' min',
    route.avoidTolls ? 'Avoid tolls' : 'Tolls allowed',
  ].filter(Boolean).join(' · ');
}

function groupUpdate(ride, fix, now, etaSeconds) {
  const payload = { lobby:true, phase: ride.phase, private: !ride.share };
  if (!fix || now-fix.timestamp>=5000) payload.gps='lost';
  const lobby = ride.phase === 'en_route' || ride.phase === 'arrived';
  if (lobby) {
    if (ride.phase === 'en_route' && etaSeconds > 0) payload.eta = Math.min(1440, Math.ceil(etaSeconds / 60));
  }
  if (!fix || fix.timestamp > now || now - fix.timestamp >= 5000) {
    if (lobby) payload.phase = 'en_route';
    return payload;
  }
  const point = fix.point.map(value => Number(value.toFixed(4)));
  if (lobby) {
    const distance = ride.distance(fix.point, ride.route.waypoints[0]);
    if (distance > 75) payload.phase = 'en_route';
    if (distance <= 50 && Number.isFinite(fix.accuracy) && fix.accuracy > 0 && fix.accuracy <= 35) {
      payload.phase = 'arrived';
      delete payload.eta;
    }
    if (!Number.isFinite(fix.accuracy) || distance + fix.accuracy > 500 || ride.distance(point, ride.route.waypoints[0]) > 500) return payload;
    if (ride.share) payload.near_meetup = true;
  }
  if (ride.share) {
    [payload.lon, payload.lat] = point;
    if(fix.speed>=2 && Number.isFinite(fix.heading)&&fix.heading>=0&&fix.heading<360)payload.bearing=fix.heading;
    if (Number.isFinite(fix.speed) && fix.speed >= 0) payload.moving = fix.speed >= 2;
  }
  return payload;
}

export function useRoomRide(request, activeRide, riding, fixRef, etaSeconds, channel) {
  const eta = useRef(null);
  eta.current = etaSeconds;
  // Serialize shutdown across foreground changes, rapid sharing toggles and handoffs.
  const shutdown = useRef(Promise.resolve());
  const currentRide = useRef(null);
  currentRide.current = riding ? activeRide : null;
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (!activeRide || !riding) { setSnapshot(null); return; }
    let alive = true, removed = false, pending, lastFix, version = 0, expiry;
    const photos = pinPhotos();

    const key = { room: activeRide.id, revision: activeRide.revision };
    const publish = (state, pins = [], visible = false, lobby = null) => {
      clearTimeout(expiry);
      if (!pins.length) photos.clear();
      setSnapshot({ ride: activeRide, state, pins, visible, lobby });
    };
    const stop = (pause=false) => {
      if (removed) return;
      version++;
      lastFix = null;
      clearTimeout(expiry);
      if (alive) publish('checking');
      if (!activeRide.viewOnly) {
        shutdown.current = Promise.allSettled([shutdown.current, pending])
          .then(() => pause
            ? request('room:sync', {...key, phase:activeRide.phase, gps:'lost'})
            : request('room:stop', key)).catch(() => {});
      }
    };
    let sentAt = 0;
    const sync = async (backgroundFix = undefined) => {
      const background = backgroundFix !== undefined;
      const generation = version;
      await shutdown.current;
      if (!alive || removed || generation !== version) return;
      if (pending || currentRide.current !== activeRide ||
          (background ? AppState.currentState !== 'background' : AppState.currentState !== 'active')) return;
      const ticket = version;
      const sent = Date.now();
      const blocked = background ? backgroundFix && fixRef.hides(backgroundFix) : fixRef.blocked;
      const fix = background ? (blocked ? null : backgroundFix) : fixRef.current;
      if (background && fix && (sent - sentAt < 3000 || sent - fix.timestamp >= 5000 ||
          fix.timestamp <= (lastFix ?? 0))) return;
      sentAt = sent;
      const payload = { ...key };
      if (!background) payload.map_badges = photos.versions();
      if (!activeRide.viewOnly) {
        Object.assign(payload, groupUpdate(activeRide, fix, sent, eta.current));
        if (blocked) {
          payload.private = true;
          delete payload.eta;
          delete payload.lon;
          delete payload.lat;
          delete payload.bearing;
          delete payload.moving;
          delete payload.near_meetup;
        }
        if (background) delete payload.lobby;
        if (fix && fix.timestamp === lastFix) {
          delete payload.lon;
          delete payload.lat;
          delete payload.moving; delete payload.bearing;
        }
      }
      pending = request('room:sync', payload).then(result => {
        if (!alive || ticket !== version) return;
        if (background || AppState.currentState !== 'active') {
          if (result.closed) unsubscribe?.();
          if (payload.lon != null) lastFix = fix.timestamp;
          return;
        }
        if (result.closed) { publish('closed'); return; }
        if (payload.lon != null) lastFix = fix.timestamp;
        const visiblePins = photos.resolve(result.pins);
        // Age pins using server lifetime minus network time, even when the next poll hangs.
        const expire = () => {
          if (!alive || ticket !== version) return;
          const elapsed = Date.now() - sent;
          if (elapsed >= 12000) { publish('offline'); return; }
          const pins = visiblePins.filter(pin => pin.ttl * 1000 > elapsed)
            .map(pin => ({...pin,ttl:pin.ttl-elapsed/1000,stale:pin.ttl*1000-elapsed<=8000}));
          const visible = Boolean(!fixRef.blocked && activeRide.share && result.visible && result.own_ttl * 1000 > elapsed);
          const lobby = result.lobby && { ...result.lobby, attendance: result.lobby.attendance.map(row => ({
            ...row, active: row.active && row.ttl * 1000 > elapsed,
          })) };
          publish('ready', pins, visible, lobby);
          const deadline = Math.min(12000, visible ? result.own_ttl * 1000 : Infinity, ...pins.map(pin => elapsed + pin.ttl * 1000 - (pin.stale ? 0 : 8000)));
          expiry = setTimeout(expire, deadline - elapsed + 1);
        };
        expire();
      }).catch(err => {
        if (!alive || ticket !== version) return;
        if (err.message === 'Group membership required') {
          // A replacement route can be rejoined. Revoked membership cannot.
          removed = true;
          unsubscribe?.();
          unsubscribe = null;
          clearInterval(timer);
          publish('removed');
        } else if (!background) publish('offline');
      }).finally(() => { pending = null; });
      await pending;
    };
    let unsubscribe = channel && activeRide.share && !activeRide.viewOnly
      ? channel.subscribe(sync) : null;
    const listener = AppState.addEventListener('change', state => {
      if (removed) return;
      if (state === 'active') void sync();
      else if (!unsubscribe) stop(true);
      else {
        // iOS reports inactive before background. Keep the pin until a new fix or server expiry.
        version++;
        clearTimeout(expiry);
        publish('checking');
      }
    });
    sync();
    const timer = setInterval(sync, 3000);
    return () => { alive = false; unsubscribe?.(); clearInterval(timer); listener.remove();
      const next=currentRide.current;
      stop(next !== activeRide && next?.id===activeRide.id && next.revision===activeRide.revision);
     };
  }, [request, activeRide, riding, fixRef, channel]);
  return riding && activeRide && snapshot?.ride === activeRide ? snapshot : { pins: [], state: 'checking', visible: false };
}

export function riderPhase(row) {
  if (!row) return 'No response';
  if(row.active && row.gps==='lost')return 'GPS unavailable';
  if(row.status==='riding' && !row.active)return 'Offline · last riding';
  if(row.active && row.gps==='hidden' && row.status==='riding')return 'Riding · Pin hidden';
  if (row.status === 'arrived') return row.active ? 'Ready' : 'Last seen at meetup';
  if (row.status === 'en_route' && row.active && row.eta) return 'About ' + row.eta + ' min away';
  if (row.status === 'going') return 'Yet to leave';
  return row.active ? rideStatuses[row.status] : 'Last seen · ' + rideStatuses[row.status];
}

function when(value) {
  return value ? new Date(value).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Time not set';
}

const rideStatuses = { going: 'Going', en_route: 'On the way', arrived: 'Arrived', riding: 'Riding' };
const emptyFix = { current: null };

export function RidingGroups({ accountId, ownLevel, backRef, request, friends, routes, room: selection, renderMember, rideTools, onRoomChange, unread, onRead, onStart, onPlan }) {
  const [groups, setGroups] = useState(null);
  const [avatarPreviews, setAvatarPreviews] = useState({});
  const [details, setDetails] = useState(null);
  const [name, setName] = useState('');
  const {fontScale:lobbyScale,width:lobbyWidth}=useWindowDimensions();
  const [section, setSection] = useState(selection?.openChat ? 'Chat' : 'Ride');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(null);
  const [archive,setArchive]=useState(false);
  const [join,setJoin]=useState(false);
  const [code,setCode]=useState('');
  const [results,setResults]=useState(false);
  const [creating, setCreating] = useState(false);
  const [manage, setManage] = useState(false);
  const [older, setOlder] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const writing = useRef(false);
  const invitation = selection?.invited ? selection : null;
  const room = invitation ? null : selection;
  const [departure, setDeparture] = useState(null);
  const [meetup, setMeetup] = useState(null);
  const [showRoute, toggleRoute] = useState(false);
  const [showRiders, toggleRiders] = useState(false);
  
  const roomId = room?.id;
  const summaries=useSummaries(request,!roomId);
  const [past,setPast]=useState([]),[trip,chooseTrip]=useState(null);
  useEffect(()=>{
    setPast([]);chooseTrip(null);if(!roomId)return;
    let alive=true;
    request('extras:past',{room:roomId}).then(rows=>{if(alive)setPast(rows)}).catch(()=>{});
    return()=>{alive=false}
  },[roomId,request,details?.revision,results]);
  const [memberData, setMemberData] = useState(null);
  const [memberError, setMemberError] = useState('');
  const [selectedMember, setSelectedMember] = useState(null);
  const membersVersion = JSON.stringify(details?.members ?? []);
  // Never carry a member's photo or rank into a different room or membership.
  const memberProfiles = memberData?.roomId === roomId && memberData?.version === membersVersion
    ? memberData.profiles : null;
  useEffect(() => {
    if (!roomId || !details?.members) return;
    let active = true;
    let sequence = 0;
    const refresh = async () => {
      const ticket = ++sequence;
      setMemberError('');
      try {
        const profiles = await request('room:memberProfiles', { room_id: roomId });
        if (active && ticket === sequence) setMemberData({ roomId, version: membersVersion, profiles });
      } catch (err) {
        if (active && ticket === sequence) {
          setMemberData(null);
          setMemberError(err.message);
        }
      }
    };
    void refresh();
    const resume = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    return () => { active = false; resume.remove(); };
  }, [roomId, membersVersion, request, section]);
  useEffect(() => {
    if (roomId) return;
    let active = true;
    Promise.all([request('sharedRoute:list'), request('groupRide:hosting')]).then(([invites, hosted]) => {
      if (active) setOlder([...invites.filter(item => item.group_id), ...hosted.map(item => ({ ...item, hosted: true }))]);
    }).catch(() => { if (active) setOlder([]); });
    return () => { active = false; };
  }, [request, roomId]);
  const selectedProfile = memberProfiles?.find(({ handle }) => handle === selectedMember);
  const revision = details?.revision;
  const [doneRiders,done]=useState([]);
  useEffect(()=>{
    done([]); if(!roomId||!details?.started_at||section!=='Ride')return;
    let alive=true;
    const load=()=>{if(AppState.currentState==='active')request('activity:finished',{room:roomId}).then(v=>{if(alive)done(v)}).catch(()=>{})};
    load();const t=setInterval(load,30000);return()=>{alive=false;clearInterval(t)};
  },[roomId,revision,section,details?.started_at,request]);
  const share = rideTools.pinEnabled(revision);
  const canViewMap = Boolean(roomId && revision && details?.route && details.joined === true && section === 'Ride');
  const watchedRide = useMemo(() => canViewMap
    ? { id: roomId, revision, share: false, viewOnly: true } : null, [canViewMap, revision, roomId]);
  const live = useRoomRide(request, watchedRide, canViewMap, emptyFix);

  const viewerPins = live.pins;
  const [refreshId, setRefresh] = useState(0);
  const [fresh, setFresh] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [starting, setStarting] = useState(false);
  const joinRequest = useRef(null);
  useEffect(() => () => { joinRequest.current?.abort(); }, [roomId, section, revision]);
  const changeId = useRef(0);
  const pendingRefresh = useRef(false);
  const currentRoom = useRef(roomId);
  currentRoom.current = roomId;
  // A native alert can outlive its screen. Bind it to this account and
  // selection, even if the same room is opened again before confirmation.
  const session = useMemo(() => ({ mounted: false, exited: false }), [accountId, roomId, invitation?.id]);
  React.useLayoutEffect(() => {
    session.mounted = true;
    return () => { session.mounted = false; };
  }, [session]);
  const finishExit = id => {
    if (session.exited) return;
    if (roomId === id) session.exited = true;
    void clearThread(AsyncStorage, accountId, id).catch(() => {});
    rideTools.onGroupExit?.(id);
    refreshReminders();
    if (!session.mounted) return;
    setGroups(rows => rows?.filter(group => group.id !== id) ?? null);
    if (roomId === id || invitation?.id === id) {
      setDetails(null);
      setSelectedMember(null);
      setInviting(false);
      onRoomChange(null);
    }
    if (archive && !groups?.some(g => g.id !== id && g.archived)) setArchive(false);
    void onRead?.()?.catch(() => {});
    setRefresh(n => n + 1);
  };
  useEffect(() => {
    if (roomId && live.state === 'removed') finishExit(roomId);
  }, [roomId, live.state]);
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
    let cached;
    const refresh = async () => {
      if (reading || AppState.currentState !== 'active') return;
      if (writing.current) { pendingRefresh.current = true; return; }
      reading = true;
      const before = changeId.current;
      const sent = Date.now();
      try {
        const value = await request(roomId ? 'room:dashboard' : 'room:list',
          roomId ? { room: roomId, known_revision: cached?.revision } : {});
        if (!alive || writing.current || before !== changeId.current || AppState.currentState !== 'active') return;
        setError(old => old === 'Unable to refresh ride. Retrying…' ? '' : old);
        if (roomId) {
          if (value.unchanged && cached?.revision === value.revision) value.route = cached.route;
          cached = value;
          setDetails({ ...value, sent });
          onRoomChange((current) => current?.id === roomId && value?.name && current.name !== value.name
            ? { ...current, name: value.name } : current);
        } else setGroups(value);
      } catch (err) {
        if (alive && roomId && before === changeId.current && err.message==='Group membership required') {
          finishExit(roomId);
          return;
        }
        if (alive && before === changeId.current) { setFresh(false); setError(roomId ? 'Unable to refresh ride. Retrying…' : err.message); }
        return false;
      } finally { reading = false; }
    };
    const poll=visiblePoll(AppState,refresh,()=>!roomId?18000:section==='Ride'?3000:7000);
    const listener=AppState.addEventListener('change',state=>{if(state!=='active')setFresh(false)});
    return ()=>{alive=false;poll.stop();listener.remove()};
  }, [onRoomChange, request, roomId, refreshId, section]);

  const act = async (action, args, done) => {
    if (writing.current) return;
    writing.current = true;
    changeId.current++;
    setBusy(true);
    setError('');
    try {
      const result = action ? await request(`room:${action}`, args) : null;
      if (roomId === currentRoom.current) await done?.(result);
    }
    catch (err) { if (roomId === currentRoom.current) setError(err.message); }
    finally {
      writing.current = false;
      setBusy(false);
      // A new room or revision can mount before the write releases its lock.
      // Refresh it immediately instead of waiting for the next polling interval.
      if (pendingRefresh.current) {
        pendingRefresh.current = false;
        setRefresh(n=>n+1);
      }
    }
  };
  useEffect(() => {
    if (roomId) return;
    setDetails(null);
    setError('');
  }, [roomId]);

  const open = (group) => {
    setDetails(null);
    setPicker(null);
    setJoin(false);setResults(false);setSection('Ride');
    setCreating(false);
    setExpanded(false);
    setDraft(null);
    setInviting(false);
    setMemberData(null);
    setSelectedMember(null);

    setManage(false);
    setError('');
    Keyboard.dismiss();
    onRoomChange(group);
  };

  const exitGroup = ({id, owner}, action) => {
    if (!session.mounted || session.exited || writing.current) return;
    const pending = action === 'decline';
    const disband = action === 'disband';
    if (disband && owner !== true) return;
    const args = disband ? {room:id} : pending ? {room:id, pending:true} : {room:id, owner:owner === true};
    return act(null, null, async () => {
      try {
        const ok = await request(disband ? 'room:disband' : 'room:leave', args);
        if (!ok) throw Error('The group changed. Please try again.');
      } catch (err) {
        if (!session.mounted) return;
        if (err.message === 'Group membership required') return finishExit(id);
        setRefresh(n => n + 1);
        Alert.alert(pending ? 'Couldn’t decline invitation' : disband ? 'Couldn’t disband group' : 'Couldn’t leave group', err.message);
        return;
      }
      finishExit(id);
    });
  };
  const confirmExit = (group, disband = false) => {
    if (!session.mounted || session.exited || writing.current) return;
    const message = disband
      ? 'This permanently deletes the group, chat, plans and shared recaps for everyone. Personal ride history stays saved.'
      : group.owner === true
        ? 'An admin takes over automatically, or another member if there’s no admin. If you’re the last member, the group and its shared history are deleted.'
        : 'You’ll lose access to this group and its chat. Other members stay in the group.';
    const ride = rideTools.activeGroupId === group.id
      ? '\n\nGroup sharing and directions will stop. Any recording continues solo.' : '';
    Alert.alert((disband ? 'Disband ' : 'Leave ') + group.name + '?', message + ride, [
      { text:'Cancel', style:'cancel' },
      { text:disband ? 'Disband group' : 'Leave group', style:'destructive',
        onPress:() => exitGroup(group, disband ? 'disband' : 'leave') },
    ]);
  };
  const groupOptions = group => {
    if (busy || !group.accepted) return;
    Keyboard.dismiss();
    feedback();
    if (group.owner !== true) return confirmExit(group);
    Alert.alert(group.name, 'Group options', [
      { text:'Leave group', onPress:() => confirmExit(group) },
      { text:'Disband group', style:'destructive', onPress:() => confirmExit(group, true) },
      { text:'Cancel', style:'cancel' },
    ]);
  };

  const chooseSection = (item) => {
    if (item !== section) feedback();
    Keyboard.dismiss();
    setSelectedMember(null);
    setSection(item);
  };
  const [draft, setDraft] = useState(null);
  const [editingRevision, setEditingRevision] = useState(null);
  const scroll = useRef(null);
  useEffect(() => {
    if (!details) return;
    const sent = details.sent ?? Date.now();
    setFresh(Date.now() - sent < 9000 && AppState.currentState === 'active');
    const timer = setTimeout(() => setFresh(false), Math.max(0, sent + 9000 - Date.now()));
    const expiries = (details.attendance ?? []).filter(row => row.active && row.ttl > 0)
      .map(row => setTimeout(() => setDetails(old => old?.sent === sent ? {
        ...old, attendance: old.attendance.map(item => item.handle === row.handle ? { ...item, active: false } : item),
      } : old), Math.max(0, sent + row.ttl * 1000 - Date.now())));
    return () => { clearTimeout(timer); expiries.forEach(clearTimeout); };
  }, [details?.sent]);
  useEffect(() => {
    setManage(false);
    toggleRoute(false); toggleRiders(false);

  }, [roomId, revision]);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [section, picker]);
  const route = details?.route;
  const attendance = (details?.attendance ?? []).map(row => ({ ...row, active: fresh && row.active && (row.ttl == null || Date.now() - details.sent < row.ttl * 1000) }));
  const active = attendance.filter(row => row.active && row.gps!=='lost' && ['riding', 'en_route'].includes(row.status));
  const underway = rideUnderway({...details,attendance});
  const readyCount = attendance.filter(row => row.status === 'arrived' && row.active).length;
  const headline = !fresh ? 'Checking ride status…' : underway ? 'Ride underway' : readyCount ? readyCount + ' ready' : active.length ? 'Heading to meetup'
    : Date.parse(details?.departure_at) <= Date.now() ? 'Lobby open' : 'Planned ride';
  const meetupName = details?.meetup?.label || route?.originLabel || 'Route start';
  const edit = (nextRoute) => {
    const planned = details.departure_at ? new Date(details.departure_at) : null;
    setDraft(nextRoute);
    setEditingRevision(revision);
    setDeparture(!nextRoute && planned > new Date() ? planned : null);
    setMeetup(nextRoute ? rideTools.defaultMeetup?.() ?? null : details.meetup);
    setPicker('plan');
  };
  const cancelEdit = () => { setDraft(null); setPicker(null); };
  const updateRide = (action, args = {}) => act(action, { room: roomId, revision, ...args }, () => {
    cancelEdit();
    refreshReminders();
    if (action === 'withdraw' || action === 'status') {
      setDetails(old=>old?.revision===revision ? {...old, joined:action==='status', my_status:args.status??null} : old);
    } else setDetails(null);
    setRefresh(n => n + 1);
  });
  const save = () => {
    if (!meetup || editingRevision !== revision) return;
    const previous = Date.parse(details.departure_at);
    if (!draft && (departure ? previous === departure.getTime() : previous <= Date.now())
        && JSON.stringify(meetup) === JSON.stringify(details.meetup)) {
      cancelEdit();
      return;
    }
    const post = () => act(null, null, async () => {
      const prepared = await rideTools.prepareRoute(draft || route, meetup);
      if (roomId !== currentRoom.current) return;
      await request('room:route', groupRoutePost(roomId, revision, prepared, meetup, departure));
      refreshReminders();
      if (roomId !== currentRoom.current) return;
      cancelEdit();
      setDetails(null);
      setRefresh(n => n + 1);
    });
    if (!route) return post();
    Alert.alert('Update this ride?', 'This resets RSVPs and stops live sharing for the current plan.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Update ride', onPress: post },
    ]);
  };
  const expired=route&&!active.length&&!readyCount&&Date.parse(details.departure_at)<Date.now()-86400000;
  const stage = details?.my_status === 'riding' ? 'Rejoin ride' : underway ? 'Join ride' : 'Join lobby';
  const rideSummary = details && (route&&!expired ? (
    <Pressable accessibilityRole="button" style={[styles.pinnedRide, styles.row]} onPress={() => {chooseSection('Ride');setResults(false)}}>
      <View style={styles.fill}>
        <Text numberOfLines={1} style={styles.author}>{route.name}</Text>
        <Text numberOfLines={1} style={active.length ? styles.live : styles.note}>
          {active.length ? headline + ' · ' + active.length + ' active' : Date.parse(details.departure_at)>Date.now() ? when(details.departure_at) : headline}
        </Text>
        <Text numberOfLines={1} style={styles.note}>{meetupName} · {attendance.length} going</Text>
      </View>
      <Text style={[styles.link,{maxWidth:115}]}>{stage} ›</Text>
    </Pressable>
  ) : <View style={styles.row}>
    <View style={styles.fill}><Action label="+ Invite friends" onPress={() => { setInviting(true); chooseSection('Members'); }} /></View>
    <View style={styles.fill}><Action primary label="Plan ride" onPress={() => chooseSection('Ride')} /></View>
  </View>);
  const planRoute = draft || route;
  const liveLabel = !details?.joined ? 'Join this ride to see live pins' : live.state === 'checking' ? 'Checking pins…' : live.state === 'removed' ? 'Group unavailable' : live.state === 'closed' ? 'Plan changed'
    : live.state === 'offline' ? 'Map offline · retrying' : viewerPins.length ? viewerPins.length + ' on map' : 'No live pins';

  const availableFriends = friends.filter(friend => !details?.members?.some(member => member.handle === friend.handle));
  const moving = viewerPins.filter(pin => !pin.stale && pin.moving === true).length;
  const targets=viewerPins.filter(pin=>!pin.stale && attendance.some(r=>!r.self && r.handle===pin.handle && r.status==='riding' && r.active));
  const confirmTarget=pin=>Alert.alert('Catch up to @'+pin.handle+'?',
    'Directions update towards the rider along the shared route. '+(share?'Your live pin will be shared.':'Your pin stays hidden.'),[
    {text:'Cancel',style:'cancel'},{text:'Get directions',onPress:()=>start(false,pin)}]);
  const start = async (viaMeetup = false, target = null) => {
    if (writing.current || joinRequest.current) return;
    const controller = new AbortController();
    joinRequest.current = controller;
    setStarting(true);
    try {
      await act(null, null, () => rideTools.withGps(async cancelled => {
        // Read the latest plan *after* acquiring GPS. The host may have
        // launched the ride or changed the route while we were waiting.
        const latest = await request('room:dashboard', { room: roomId });
        if (cancelled()) return;
        if (latest.revision !== revision) {
          setDetails({ ...latest, sent: Date.now() });
          setError('The plan changed. Check the new details before starting.');
          return;
        }
        if (target) await rideTools.catchUp(roomId, latest, share, target, cancelled);
        else await onStart(roomId, latest, share, viaMeetup, cancelled);
      }, controller.signal));
    } finally {
      joinRequest.current = null;
      setStarting(false);
    }
  };
  const chooseRoute = section === 'Ride' && (!route || picker === 'route') && <>
    <View style={styles.card}>
      <Text style={styles.hero}>Plan a ride</Text>

      <Action primary label="Create route" disabled={busy} onPress={() => onPlan({ id: roomId, name: room.name, draftRevision: revision, replacing: Boolean(route) })} />
      {routes.length > 0 && <Text style={styles.eyebrow}>SAVED ROUTES</Text>}
      {routes.map((item, i) => <Action key={i} label={item.name + '  ›'} disabled={busy} onPress={() => edit(item)} />)}
      {route && <Action label="Cancel" disabled={busy} onPress={cancelEdit} />}
    </View>
  </>;
  const visibleGroups = (groups ?? []).filter(group => invitation ? group.id===invitation.id : Boolean(group.archived)===archive)
    .sort((a, b) => Number(a.accepted) - Number(b.accepted) || (unread[b.id] || 0) - (unread[a.id] || 0));
  const currentGroup = room && details && {id:roomId, name:details.name || room.name, owner:details.owner};
  useNestedBack(backRef, starting ? () => joinRequest.current?.abort() : busy ? () => {} : selectedMember ? () => setSelectedMember(null)
    : section === 'Ride' && picker ? cancelEdit
    : section === 'Members' && inviting ? () => setInviting(false)
    : section === 'Ride' && manage ? () => setManage(false)
    : creating ? () => setCreating(false) : join ? ()=>setJoin(false) : !room && archive ? ()=>setArchive(false) : null);
  if (!room) return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
    {!groups && !error && <StateCard title="Loading groups…" loading />}
    {error ? <StateCard title="Groups unavailable" detail={error} retry={() => { setError(''); setRefresh(n => n+1); }} /> : null}
      {invitation && <Action label="All groups" onPress={() => onRoomChange(null)} />}
      {invitation && !visibleGroups.length && <Text style={styles.text}>{groups ? 'This invitation may have expired.' : 'Loading invitation…'}</Text>}
      {!invitation && !creating && !archive && <View style={styles.row}>
        <View style={styles.fill}><Action primary label="+ New group" onPress={()=>setCreating(true)}/></View>
        <View style={styles.fill}><Action label="Join via link" onPress={()=>setJoin(!join)}/></View>
      </View>}
      {join && !archive && <>
        <TextInput placeholder="Paste JOYRYDE invitation" placeholderTextColor="#aaa" value={code} onChangeText={setCode} autoCapitalize="none" style={styles.input}/>
        <Action primary label="Join group" disabled={busy||!code.trim()} onPress={()=>{
          const token=code.match(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i)?.[0];
          if(!token)return setError('Paste the complete invitation.');
          act('plus:joinLink',{token},group=>{setJoin(false);setCode('');open(group)});
        }}/>
      </>}
      {!invitation && (archive||groups?.some(g=>g.archived)) && <Action label={archive?'Active groups':'Archived groups'} onPress={()=>setArchive(!archive)}/>}
      {!invitation && !creating && groups?.length === 0 && <Text style={styles.note}>Create a group to chat and plan rides with friends. Invitations appear here.</Text>}
      {!invitation && creating && <>
      <TextInput autoFocus accessibilityLabel="Group name" placeholder="Group name" placeholderTextColor="#aabacb"
        value={name} onChangeText={setName} maxLength={60} style={styles.input} />
      <Action primary label="Create group" disabled={busy || !name.trim()} onPress={() =>
        act('create', { name: name.trim() }, (id) => { open({ id, name }); setName(''); })} />
      <Action label="Cancel" onPress={() => setCreating(false)} />
      </>}
      <View style={styles.groupList}>
        {visibleGroups.map((group) => group.accepted ? (
          <Pressable key={group.id} accessibilityRole="button"
            accessibilityLabel={unread[group.id] ? `${group.name}, ${unread[group.id]} unread` : group.name}
            accessibilityHint="Opens the group. Hold for group options."
            accessibilityActions={[{name:'options', label:'Group options'}]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'options') groupOptions(group); }}
            disabled={busy} onPress={() => open(group)} onLongPress={() => groupOptions(group)}
            style={({ pressed }) => [styles.groupTile, pressed && styles.groupTilePressed]}>
            {group.picture&&<Image source={{uri:'data:image/jpeg;base64,'+group.picture}} style={{width:50,height:50,borderRadius:25}}/>}
            <View style={[styles.fill, styles.groupIdentity]}>
              <Text style={styles.title}>{group.name}{group.muted?' · Muted':''}</Text>
              {summaries[group.id]?.sent&&<Text style={styles.note} numberOfLines={1}>{new Date(summaries[group.id].sent).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})} · {summaries[group.id].body}</Text>}
              {summaries[group.id]?.live&&<Text style={styles.live}>● Riding now</Text>}
              {group.ride_name && !(Date.parse(group.departure_at)<Date.now()-86400000) && <Text numberOfLines={2} style={styles.note}>{group.ride_name}{Date.parse(group.departure_at)>Date.now() ? ' · ' + when(group.departure_at) : ''}</Text>}
              {avatarPreviews[group.id] && <MemberLineup preview={avatarPreviews[group.id]} ownLevel={ownLevel} />}
            </View>
            {unread[group.id] > 0 && <View style={styles.unreadBadge}>
              <Text style={styles.unreadText}>{unread[group.id]}</Text>
            </View>}
            <Text accessible={false} style={styles.groupChevron}>›</Text>
          </Pressable>
        ) : (
          <View style={styles.card} key={group.id}>
            <Text style={styles.title}>{group.name}</Text>
            <Text style={styles.note}>Group invitation</Text>
            <Action primary label="Join group" disabled={busy} onPress={() =>
              act('accept', { room: group.id }, (accepted) => {
                if (accepted) open(group);
                else setError('This invitation is no longer available.');
              })} />
            <Action label="Decline invitation" disabled={busy}
              onPress={() => exitGroup(group, 'decline')} />
          </View>
        ))}
      </View>
      {!invitation && older.length > 0 && <Action label={expanded ? 'Hide earlier rides' : 'Earlier ride invitations ›'} onPress={() => setExpanded(!expanded)} />}
      {!invitation && expanded && older.map(item => <Action key={item.id ?? item.group_id}
        label={item.name || item.route?.name || 'Ride invitation'} disabled={busy}
        onPress={() => act(null, null, () => item.hosted ? rideTools.openHosted(item.group_id) : rideTools.openInvite(item.id))} />)}
  </ScrollView>;

  return <View style={styles.fill}>
    <View accessibilityRole="tablist" style={[styles.sectionTabs,(lobbyScale>1.3||lobbyWidth<350)&&{flexWrap:'wrap'}]}>
      {['Ride', 'Chat', 'Members'].map((item) => (
        <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: section === item }}
          onPress={() => chooseSection(item)}
          style={[styles.sectionTab,(lobbyScale>1.3||lobbyWidth<350)&&{minWidth:120,paddingVertical:6}, section === item && styles.selectedTab]}>
          <Text style={section === item ? styles.selectedText : styles.author}>{item}{item === 'Chat' && unread[roomId] > 0 ? ' · ' + unread[roomId] : ''}</Text>
        </Pressable>
      ))}
    </View>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.text}>{error}</Text> : null}
    {section === 'Chat' && rideSummary}
    <View style={section === 'Chat' ? styles.fill : styles.hidden}>
      <RoomChat accountId={accountId} groupSession={session} profiles={memberProfiles} onProfile={handle => { chooseSection('Members'); setSelectedMember(handle); }} key={roomId} roomId={roomId} request={request} active={section === 'Chat'}
        unread={unread[roomId]} onRead={onRead} />
    </View>
    {section !== 'Chat' && <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
      {!details && !error && <StateCard loading title="Loading group…" />}
      {details && (section === 'Ride' ? (
        picker === 'plan' ? <View style={styles.card}>
          <Text style={styles.hero}>{planRoute?.name}</Text>
          {editingRevision !== revision ? <Text style={styles.note}>This plan changed. Return to the ride to see the latest details.</Text> : <>
            {rideTools.renderPlanFields({ departure, setDeparture, meetup, setMeetup, busy, source: planRoute })}
            <Text style={styles.note}>The group can see {meetup?.source === 'current' ? 'your current spot as the meetup' : 'the meetup'}, stops and finish.</Text>
            <Action primary label={busy ? 'Sharing…' : 'Share route'} disabled={busy || !meetup} onPress={save} />
          </>}
          <Action label="Cancel" disabled={busy} onPress={cancelEdit} />
        </View> : !route || picker === 'route' ? chooseRoute : <>
          <View style={styles.pinnedRide}>
            <Text accessibilityLiveRegion="polite" style={styles.eyebrow}>{headline.toUpperCase()}</Text>
            <Text style={styles.hero} numberOfLines={lobbyScale>1.3?0:2}>{route.name}</Text>
            <Text style={styles.text} numberOfLines={2}>Meet at {meetupName}</Text>
            {!underway && Date.parse(details.departure_at)>Date.now() && <Text style={styles.live}>{when(details.departure_at)}</Text>}
            {rideTools.inRide ? <Text style={styles.note}>Return to the map to manage your ride.</Text> : <>
              {starting && rideTools.findingGps ? (
                <Action label="Finding your location… Cancel" onPress={() => joinRequest.current?.abort()} />
              ) : <Action primary label={starting?'Joining…':stage} disabled={busy || live.state === 'closed' || live.state === 'removed'} onPress={()=>start()}/>}
              <View style={styles.row}>
                <Text style={[styles.text, styles.fill]}>Share with riders</Text>
                <Switch accessibilityLabel="Share live location with riders" value={share} disabled={busy} onValueChange={enabled => rideTools.setPinEnabled(revision, enabled)} trackColor={{ true: '#087F96' }} />
              </View>
              <Text style={styles.note}>{share ? 'Live within 500 m of meetup and on the ride, even in Ghost Mode. Privacy zones apply.' : 'Status and ETA only.'}</Text>
              {underway && targets.length>0 && <Action label={'Catch up to @'+targets[0].handle} disabled={busy} onPress={()=>confirmTarget(targets[0])}/>}
            </>}
            <View style={styles.row}>
              <View style={styles.fill}><Action label={showRoute?'Hide route':'Route & stops'} onPress={()=>toggleRoute(v=>!v)}/></View>
              <View style={styles.fill}><Action label={showRiders?'Hide riders':'Riders · '+attendance.length} onPress={()=>toggleRiders(v=>!v)}/></View>
            </View>
            {showRoute && <>
            {rideTools.renderMap(details.meetup?.point ?? route.waypoints?.[0], viewerPins, route)}
            <Timeline route={route} meetup={meetupName} departure={details.departure_at} started={underway}/>
            <Text style={styles.note}>{routeSummary(route)}</Text>
              {underway && !rideTools.inRide && <Action label="Navigate to original meetup" disabled={busy} onPress={()=>start(true)}/>}
            </>}
            {showRiders && <>
              <Text style={styles.note}>{liveLabel}{moving ? ' · '+moving+' moving' : ''}</Text>
            {!doneRiders.length && attendance.length === 0 && !viewerPins.length && <Text style={styles.text}>No one has joined yet.</Text>}
            {[...new Set([...viewerPins.map(pin => pin.handle), ...attendance.map(row => row.handle), ...doneRiders])].map(handle => {
              const pin = viewerPins.find(item => item.handle === handle);
              const row = attendance.find(item => item.handle === handle);
              const label = pin ? pin.stale ? 'Last seen' : pin.moving === true ? 'Moving' : pin.moving === false ? 'Stopped or slow' : 'Live' : '';
              const canFollow=targets.includes(pin)&&!rideTools.inRide;
              return <Pressable key={handle} style={styles.rider} accessibilityRole={canFollow?'button':'text'}
                disabled={!canFollow || busy} onPress={()=>confirmTarget(pin)}>
                <MemberAvatar member={pin ?? memberProfiles?.find(m => m.accepted && m.handle === handle)
                  ?? {handle, self:row?.self}} ownLevel={ownLevel} />
                <View style={[styles.dot, pin && !pin.stale && styles.green]} />
                <View style={styles.fill}>
                  <Text style={styles.text}>{row?.self ? 'You' : '@' + handle}</Text>
                  <Text style={styles.note}>{doneRiders.includes(handle)&&!row?.active?'Finished':row ? riderPhase(row) : 'Active'}{pin ? ' · ' + label : ''}</Text>
                </View>
                <Text style={pin && !pin.stale ? styles.live : styles.delivery}>{pin ? (pin.stale?'Last seen':canFollow?'Catch up ›':'On map')
                  : row?.self && rideTools.onMap === roomId ? 'On map' : live.state === 'ready' ? 'Off map' : 'Checking…'}</Text>
              </Pressable>;
            })}
            {!rideTools.inRide && (details.joined || underway || Date.parse(details.departure_at)>Date.now()) &&
              <Action label={details.joined ? 'Leave ride' : underway ? 'Join to view live pins' : 'RSVP for later'} disabled={busy}
                onPress={() => details.joined ? Alert.alert('Withdraw from this ride?', 'You’ll stay in the group.', [
                  { text: 'Cancel' }, { text: 'Withdraw', onPress: () => updateRide('withdraw') },
                ]) : updateRide('status', { status: 'going' })} />}
            </>}
          </View>
          {details.can_edit && <View style={styles.card}>
            <Action label={manage ? 'Done' : 'Manage ride  ›'} onPress={() => setManage(v => !v)} />
            {manage && <>
            <Action label="Edit meetup & departure" disabled={busy} onPress={() => edit(null)} />
            <Action label="Replace route" disabled={busy} onPress={() => setPicker('route')} />
            <Action label="Close group ride" disabled={busy} onPress={() => Alert.alert('Close ride for everyone?',
              'Live sharing ends and the plan is removed. Individual recordings and group chat continue.', [
                { text: 'Cancel' }, { text: 'Close ride', style: 'destructive', onPress: () => updateRide('close') },
              ])} />
            </>}
          </View>}
      {section==='Ride' && details && !picker && <><Action label={results?'Hide recaps':'Ride recaps'} onPress={()=>setResults(!results)}/>
       {results&&<>
        {past.length>1&&<ScrollView horizontal contentContainerStyle={{gap:6}}>{past.map(t=><Action key={t.revision} primary={(trip||past[0]?.revision)===t.revision} label={when(t.started)} onPress={()=>chooseTrip(t.revision)}/>)}</ScrollView>}
        <Results key={trip||past[0]?.revision||roomId} request={request} session={{room:roomId,revision:trip||past[0]?.revision||undefined}}/></>}</>}
        </>
      ) : (
        <View style={styles.card}>
          {selectedProfile ? <Action label="‹ All members" onPress={() => setSelectedMember(null)} />
            : <Text style={styles.title}>Members</Text>}
          <GroupSettings key={selectedProfile?.handle||roomId} api={toolsFor(request,roomId)} details={details}
            member={selectedProfile?details.members.find(m=>m.handle===selectedProfile.handle):null}
            refresh={()=>setRefresh(n=>n+1)} exit={()=>{setSelectedMember(null);onRoomChange(null)}}/>
          {!selectedProfile && <Action primary label={inviting ? "Done" : "Invite friends"} onPress={() => setInviting(v => !v)} />}
          {!selectedProfile && inviting && !availableFriends.length && <Text style={styles.note}>{friends.length ? 'All your friends are already members or invited.' : 'Add a friend first, then invite them here.'}</Text>}
          {!selectedProfile && inviting && availableFriends
            .map((friend) => <Action key={friend.user_id} label={`Invite @${friend.handle}`} disabled={busy}
              onPress={() => act('invite', { room: roomId, rider: friend.user_id }, () => setRefresh(n => n + 1))} />)}
          {memberError ? <Text style={styles.text}>{memberError}</Text> : null}
          {!memberProfiles && !memberError && <Text style={styles.text}>Loading members…</Text>}
          {selectedProfile ? <>

            {renderMember(selectedProfile, null, true)}
            {attendance.filter(({ handle }) => handle === selectedProfile.handle).map(row =>
              <Text key={row.handle} style={styles.text}>Ride status · {riderPhase(row)}</Text>)}
          </> : memberProfiles?.map((member) => (
            <View key={member.handle}>
              {renderMember(member, () => setSelectedMember(member.handle))}
            </View>
          ))}
        </View>
      ))}
      {section === 'Members' && currentGroup && !selectedProfile && <>
        <Action label="Leave group" disabled={busy} onPress={() => confirmExit(currentGroup)} />
        {currentGroup.owner === true && <Action danger label="Disband group" disabled={busy} onPress={() => confirmExit(currentGroup, true)} />}
      </>}
    </ScrollView>}
  </View>;
}

function MemberLineup({ preview, ownLevel }) {
  return <View style={styles.avatarRow}>
    {preview.members.map((member) => <MemberAvatar key={member.handle} member={member} ownLevel={ownLevel} />)}
    {preview.extra > 0 && <View style={styles.avatar} accessible accessibilityLabel={`${preview.extra} more members`}>
      <Text style={styles.avatarText}>+{preview.extra}</Text>
    </View>}
  </View>;
}

function MemberAvatar({ member, ownLevel }) {
  const rank = cardRank(member.self && ownLevel ? {rank_level:ownLevel} : member);
  return <RiderAvatar rider={member} rank={rank} size={28} label={'@' + member.handle} />;
}

export function RoomChat({ accountId, groupSession, profiles, onProfile, roomId, request, active, unread, onRead, direct = false, onUnavailable }) {
  const motionOff=useRef(true);
  useEffect(()=>{
    let mounted=true;
    const apply=v=>{if(mounted)motionOff.current=v};
    AccessibilityInfo.isReduceMotionEnabled().then(apply).catch(()=>{});
    const sub=AccessibilityInfo.addEventListener('reduceMotionChanged',apply);
    return ()=>{mounted=false;sub.remove()};
  },[]);
  const [messages, setMessages] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const list = useRef(null);
  const version = useRef(0);
  const sending = useRef(new Set());
  const marker = useRef(null);
  const api=direct ? (op,args={})=>request('dm:'+op,{...args,peer:roomId}) : toolsFor(request,roomId);
  const unavailable=useRef(onUnavailable);
  unavailable.current=onUnavailable;
  const [older,setOlder]=useState(false);
  const [paging,page]=useState(false);
  const prefix=threadKey(accountId,direct,roomId);
  const [restored,ready]=useState(false);
  const cache=(id,value)=>cacheItem(AsyncStorage,prefix,id,value);
  const visible=useRef(new Set());
  const [viewport,moved]=useState(0);
  const viewability=useRef({minimumViewTime:250,viewAreaCoveragePercentThreshold:15}).current;
  const viewing=useRef(active);
  viewing.current=active;
  const viewed=useRef(({viewableItems})=>{
    if(!viewing.current||AppState.currentState!=='active')return;
    for(const {item} of viewableItems)if(item.id&&!item.own)visible.current.add(item.id);
    moved(n=>n+1);
  }).current;
  const history=useRef([]);
  const pendingIds=useRef(new Set());
  const pendingDates=useRef(new Map());
  const loadOlder=async()=>{
    if(paging||!messages.length)return;
    page(true);
    try{
      const packet=await api('thread',{before:messages[0].id});

      version.current+=1;
      setOlder(packet.rows.length===50);
      history.current=mergeRows(packet.rows,history.current);
      setMessages(current=>mergeRows(packet.rows,current));
    }catch(e){
      if(e.friendUnavailable)unavailable.current?.();else setError(e.message);
    }finally{page(false)}
  };
  const [meta,info]=useState({});
  const [reply,quote]=useState(null);
  const [options,select]=useState(null);
  const [divider,divide]=useState(null);
  const positioned=useRef(false);
  const scrollRetry=useRef(null);
  const attempts=useRef(0);
  const missedIndex=({index,averageItemLength})=>{
    if(!viewing.current||attempts.current++>=4)return;
    list.current?.scrollToOffset({offset:index*averageItemLength,animated:false});
    clearTimeout(scrollRetry.current);
    scrollRetry.current=setTimeout(()=>{
      if(viewing.current)list.current?.scrollToIndex({index,animated:false,viewPosition:0.7});
    },150);
  };
  useEffect(()=>()=>clearTimeout(scrollRetry.current),[active]);
  const [unreadTarget,target]=useState(null);
  const typing=useRef(0);
  const [photo,attach]=useState(null);
  const input=useRef(null);
  const respond=React.useCallback(item=>{quote(item);select(null);input.current?.focus()},[]);
  const action=(op,args)=>{select(null);api(op,args).catch(e=>setError(e.message))};


  useEffect(()=>{
    let alive=true;
    readCache(AsyncStorage,prefix).then(({draft:cached,pending})=>{
      if(!alive)return;
      setDraft(cached.body||'');quote(cached.reply||null);attach(cached.photo||null);
      pendingIds.current=new Set(pending.map(item=>item.client_id));
      pendingDates.current=new Map(pending.map(m=>[m.client_id,Date.parse(m.sent_at)]));
      setOutbox(pending);
    }).catch(()=>setError('Unable to restore unsent messages.')).finally(()=>{if(alive)ready(true)});
    return ()=>{alive=false};
  },[prefix]);
  const dirty=useRef();
  const flush=React.useCallback(()=>{
    if(dirty.current===undefined || groupSession?.exited)return;
    const saved=dirty.current;
    dirty.current=undefined;
    void cacheItem(AsyncStorage,prefix,'draft',saved).catch(()=>setError('Could not save your draft.'));
  },[prefix,groupSession]);
  useEffect(()=>{
    if(!restored)return;
    dirty.current=draft||photo||reply?{body:draft,photo,reply:reply?{body:reply.body,id:reply.id}:null}:null;
    const timer=setTimeout(flush,250);
    return ()=>clearTimeout(timer);
  },[draft,reply,photo,restored,flush]);
  useEffect(()=>{
    const sub=AppState.addEventListener('change',state=>{if(state!=='active')flush()});
    return ()=>{sub.remove();flush()};
  },[flush]);
  const discard=item=>{
    pendingIds.current.delete(item.client_id);
    pendingDates.current.delete(item.client_id);
    setOutbox(items=>items.filter(e=>e.client_id!==item.client_id));
    void cache(item.client_id,null).catch(()=>setError('Could not clear this pending item.'));
  };

  useEffect(() => {
    if (!active || !restored) return;
    let mounted = true;
    let reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState !== 'active') return;
      reading = true;
      const snapshot = version.current;
      try {
        const packet=await loadThread(args=>api('thread',args),history.current,
          ()=>mounted&&AppState.currentState==='active'&&snapshot===version.current,
          Math.min(...pendingDates.current.values()));
        const rows=packet.rows;
        if (!mounted || AppState.currentState!=='active' || snapshot !== version.current) return;
        if(!positioned.current && rows.length){
          const first=rows.find(row=>!row.own&&row.id>packet.read);
          positioned.current=true;
          if(first){
            divide(first.id);
            target(first.id);
          }
        }
        info(packet);
        history.current=rows;
        setOlder(packet.older);
        setMessages(history.current);
        const confirmed = new Set(rows.filter((row) => row.own).map((row) => row.client_id));
        for(const id of confirmed)if(pendingIds.current.has(id))discard({client_id:id});
        setError('');
      } catch (err) {
        if (mounted && direct && err.friendUnavailable) {
          setMessages([]);setOutbox([]);info({});unavailable.current?.();
        } else if (mounted) setError(err.message || 'Could not refresh chat.');
        return false;
      } finally { reading = false; }
    };
    let online=false,stop;
    const poll=visiblePoll(AppState,refresh,()=>online?12000:2500);
    request('watchInbox',{refresh:poll.refresh,connected:value=>{online=value}}).then(unsubscribe=>{if(mounted)stop=unsubscribe;else unsubscribe?.()}).catch(()=>{});
    const notifications = Notifications.addNotificationReceivedListener(({ request: notice }) => {
      if (notice.content.data?.owner===accountId && (direct ? notice.content.data?.peer : notice.content.data?.roomId) === roomId) void poll.refresh();
    });
    return () => {
      mounted = false;stop?.();
      poll.stop();
      notifications.remove();
    };
  }, [active, request, roomId,restored]);

  useEffect(()=>{
    if (!active || unreadTarget==null) return;
    const index=messages.slice().reverse().findIndex(m=>m.id===unreadTarget);
    if(index<0)return;
    const frame=requestAnimationFrame(()=>{
      list.current?.scrollToIndex({index:index+outbox.length,animated:false,viewPosition:0.7});
      target(null);
    });
    return ()=>cancelAnimationFrame(frame);
  },[active,unreadTarget,messages,outbox.length]);
  useEffect(()=>{
    if(!active||meta.read==null||AppState.currentState!=='active')return;
    const through=readThrough(messages,meta.read,visible.current);
    if(through<=meta.read||through<=(marker.current||0))return;
    marker.current=through;
    void onRead(roomId,through).catch(()=>{if(marker.current===through)marker.current=null});
  },[active,viewport,messages,meta,onRead,roomId]);

  const send = async (item) => {
    if (!viewing.current || sending.current.has(item.client_id)) return;
    sending.current.add(item.client_id);
    setOutbox((items) => [...items.filter((entry) => entry.client_id !== item.client_id), { ...item, failed: false }]);
    try {
      pendingIds.current.add(item.client_id);
      await cacheItem(AsyncStorage,prefix,item.client_id,item,!item.failed);
      const confirmed = await api('send',{body:item.body,key:item.client_id,message:item.reply,photo:item.photo});
      version.current += 1;
      setMessages(rows=>mergeRows(rows,[confirmed]));
      discard(item);
    } catch (e) {
      if (direct && e.friendUnavailable) return unavailable.current?.();
      if (/abusive language|photo cannot be shared/.test(e.message)) {
        discard(item);
        setDraft(current=>current || item.body);
        Alert.alert('Message not sent',e.message);
        return;
      }
      setOutbox((items) => items.map((entry) => entry.client_id === item.client_id ? { ...entry, failed: true } : entry));
    } finally { sending.current.delete(item.client_id); }
  };
  const submit = () => {
    const body = draft.trim() || (photo?'Photo':'');
    if (!body) return;
    dirty.current=undefined;setDraft('');quote(null);attach(null);
    void send({ own: true, body, reply:reply?.id,quote:reply?.body,photo, sent_at: new Date().toISOString(), client_id: `${Date.now()}-${Math.random().toString(36).slice(2)}` });
    list.current?.scrollToOffset({ offset: 0, animated: !motionOff.current });
  };
  const moderate = (entry) => {
    Alert.alert(entry.handle ? `@${entry.handle}` : 'Message options', 'Manage this chat message.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', onPress: () => void (direct?api('report',{message:entry.id}):request('room:report', { room: roomId, id: entry.id }))
        .then(() => Alert.alert('Report sent')).catch((err) => setError(err.message)) },
      { text: 'Block', style: 'destructive', onPress: () => void request('block', { user_id: entry.sender })
        .then(() => {
          version.current += 1;
          history.current=history.current.filter(m=>m.sender!==entry.sender);
          setMessages((rows) => rows.filter(({ sender }) => sender !== entry.sender));
          if(direct)unavailable.current?.();
        }).catch((err) => setError(err.message)) },
    ]);
  };

  const faces = useMemo(() => new Map((profiles ?? []).filter(member => member.accepted)
    .map(member => [member.handle, member])), [profiles]);
  const thread = [...messages, ...outbox].reverse();
  return <View style={styles.fill}>
    {error ? <Text accessibilityLiveRegion="polite" style={styles.text}>{error}</Text> : null}
    {meta.pin&&<Pressable style={styles.pinnedRide} onLongPress={()=>meta.manager&&action('pin',{})}><Text style={ui.detail} numberOfLines={2}>Pinned · {meta.pin.body}</Text></Pressable>}
    <FlatList ref={list} onScrollToIndexFailed={missedIndex} onScrollBeginDrag={()=>clearTimeout(scrollRetry.current)} style={styles.fill} inverted keyboardShouldPersistTaps="always" keyboardDismissMode="on-drag"
      data={thread}
      viewabilityConfig={viewability} onViewableItemsChanged={viewed}
      ListFooterComponent={older?<Action label={paging?'Loading…':'Earlier messages'} disabled={paging} onPress={loadOlder}/>:null}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 48 }}
      keyExtractor={(item) => item.client_id ? `local-${item.client_id}` : `message-${item.id}`}
      contentContainerStyle={styles.thread}
      renderItem={({ item, index }) => {
        const previous = thread[index + 1];
        const date=new Date(item.sent_at);
        const separate=!previous||date.toDateString()!==new Date(previous.sent_at).toDateString();
        const grouped = !separate && item.id!==divider && previous && (item.own ? previous.own : item.sender && previous.sender === item.sender)
          && Math.abs(Date.parse(item.sent_at) - Date.parse(previous.sent_at)) < 120000;
        const profile = faces.get(item.handle);
        return (
          <SwipeReply item={item} onReply={respond}>
          {separate&&<Text style={[styles.note,{textAlign:'center',paddingVertical:10}]}>{date.toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'})}</Text>}
          {divider===item.id&&<Text style={[styles.link,{textAlign:'center',marginVertical:8}]}>— New messages —</Text>}
          <View style={[styles.chatRow, !grouped && styles.newBubbleGroup, item.own && styles.sentRow]}>
          {!item.own && <View style={styles.faceSlot}>
            {!grouped && <Pressable accessibilityRole="button" disabled={!profile}
              accessibilityLabel={item.handle ? 'View @' + item.handle : 'Former rider'} onPress={() => onProfile(item.handle)}>
              <MemberAvatar member={profile || { handle: item.handle || '?' }} />
            </Pressable>}
          </View>}
          <Pressable style={[styles.bubble, item.own && styles.ownBubble]}
            accessibilityHint={item.failed ? 'Tap to retry' : !item.own && item.sender ? 'Long press for message options' : undefined}
            onPress={item.failed ? () => void send(item) : undefined}
            onLongPress={item.failed ? ()=>Alert.alert('Discard unsent message?',undefined,[{text:'Cancel'},{text:'Discard',style:'destructive',onPress:()=>discard(item)}]) : item.id ? ()=>{Keyboard.dismiss();select(item)}:undefined}
            accessibilityActions={!item.own && item.sender ? [{ name: 'activate', label: 'Message options' }] : undefined}
            onAccessibilityAction={!item.own && item.sender ? () => moderate(item) : undefined}>
            {!item.own && !grouped && <Text style={styles.sender}>{item.handle ? `@${item.handle}` : 'Former rider'}</Text>}
            {item.quote&&<Text style={styles.note} numberOfLines={2}>↳ {item.quote}</Text>}
            {item.has_photo&&<Photo api={api} id={item.id}/>}
            <Text style={styles.messageText}>{item.body}</Text>
            {item.reactions?.length>0&&<Text style={styles.delivery}>{item.reactions.map(t=>t.emoji).join(' ')}</Text>}
            {!item.id ? <Text style={styles.delivery}>{item.failed ? 'Couldn’t send · Tap to retry' : 'Sending…'}</Text>
              : !grouped && <Text style={styles.delivery}>
                {new Date(item.sent_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </Text>}
          </Pressable>
          </View></SwipeReply>
        );
      }} />
    {meta.typing?.length>0&&<Text style={styles.note}>{meta.typing.join(', ')} typing…</Text>}
    {options&&<View style={ui.card}>
      <View style={styles.row}>{['👍','❤️','😂','🔥','🏍️'].map(emoji=><Pressable key={emoji} style={{padding:7}} onPress={()=>action('react',{message:options.id,emoji:options.reactions?.some(r=>r.mine&&r.emoji===emoji)?null:emoji})}><Text style={{fontSize:21}}>{emoji}</Text></Pressable>)}</View>
      <ScrollView horizontal contentContainerStyle={{gap:6}}>
        <Action label="Reply" onPress={()=>respond(options)}/>
        {meta.manager&&<Action label={meta.pin?.id===options.id?'Unpin':'Pin'} onPress={()=>action('pin',{message:meta.pin?.id===options.id?null:options.id})}/>}
        {!options.own&&options.sender&&<Action label="Report / block" onPress={()=>{select(null);moderate(options)}}/>}
        <Action label="Close" onPress={()=>select(null)}/>
      </ScrollView>
    </View>}
    {reply&&<Pressable onPress={()=>quote(null)}><Text style={styles.note} numberOfLines={1}>×  Replying to {reply.body}</Text></Pressable>}
    {photo&&<Pressable onPress={()=>attach(null)}><Text style={styles.link}>× Remove attached photo</Text></Pressable>}
    <View style={styles.composer}>
      <Pressable accessibilityRole="button" accessibilityLabel="Attach photo" style={{padding:9}} onPress={()=>pickImage().then(p=>p&&attach(p)).catch(e=>setError(e.message))}><Text style={[styles.link,{fontSize:24}]}>＋</Text></Pressable>
      <TextInput accessibilityLabel={direct?'Direct message':'Group message'} placeholder="Message" placeholderTextColor="#aabacb"
        ref={input} editable={restored} value={draft} onChangeText={v=>{setDraft(v);if(v&&Date.now()-typing.current>3000){typing.current=Date.now();void api('typing').catch(()=>{})}}} multiline maxLength={1000} style={[styles.input, styles.composerInput]} />
      <Action primary label="Send" disabled={!restored||(!draft.trim()&&!photo)} onPress={submit} />
    </View>
  </View>;
}

function Action({ label, disabled, onPress, primary, danger }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[styles.button, primary && styles.primary, disabled && { opacity: 0.5 }]}><Text style={[primary ? styles.primaryLabel : styles.author, danger && {color:ink.danger}]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  link: { color: '#73DCFF', fontWeight: '700', fontSize: 15 },
  chatRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  sentRow: { justifyContent: 'flex-end' },
  faceSlot: { width: 34, alignItems: 'center', paddingTop: 2 },
  sender: { color: '#FFABD6', fontSize: 13, fontWeight: '700' },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  primary: ui.primary,
  primaryLabel: { color: ink.onAccent, fontWeight: '800', fontSize: 16 },
  hero: { fontSize: 23, fontWeight: '800', color: '#fff' },
  eyebrow: { fontSize: 12, fontWeight: '800', letterSpacing: 1.1, color: '#62DDF4' },
  note: ui.detail,
  live: { color: ink.live, fontWeight: '700', fontSize: 14 },
  rider: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopColor: '#3B3B40', borderTopWidth: 1 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#738392' },
  green: { backgroundColor: '#67F4BF' },
  pinnedRide: { backgroundColor: '#202024', borderLeftColor: '#FF58AC', borderLeftWidth: 3, borderRadius: 12, padding: 14, gap: 7 },
  groupList: { gap: 14, paddingTop: 8 },
  groupTile: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 70,
    borderRadius: 16, borderWidth: 1, borderColor: '#35353C', backgroundColor: '#212125' },
  groupTilePressed: { backgroundColor: '#313137', borderColor: '#70DCFF' },
  groupIdentity: { gap: 8 },
  groupChevron: { color: '#AFCBD8', fontSize: 26 },
  unreadBadge: { backgroundColor: '#70DCFF', borderRadius: 11, minWidth: 22, height: 22,
    paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  unreadText: { color: '#0B1119', fontSize: 12, fontWeight: '800' },
  avatarRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  avatar: { width: 28, height: 28, borderRadius: 14, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#393940', borderWidth: 1, borderColor: '#505059' },
  avatarText: { color: '#E0F6FF', fontSize: 11, fontWeight: '700' },
  list: { gap: 10, paddingVertical: 12 },
  sectionTabs: { flexDirection: 'row', gap: 6, marginVertical: 8 },
  sectionTab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44, borderRadius: 10, backgroundColor: '#303036' },
  selectedTab: { backgroundColor: '#F5F5F7' },
  selectedText: { color: '#0B1119', fontWeight: '800' },
  thread: { paddingVertical: 12, gap: 4 },
  bubble: { alignSelf: 'flex-start', maxWidth: '85%', borderRadius: 16, backgroundColor: '#29292E', paddingHorizontal: 13, paddingVertical: 9, gap: 4 },
  newBubbleGroup: { marginBottom: 8 },
  ownBubble: { backgroundColor: '#4F2850', borderBottomRightRadius: 5 },
  messageText: { color: '#F5F8FC', fontSize: 16, lineHeight: 22 },
  delivery: { color: '#C3C3CA', fontSize: 12 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', paddingVertical: 8, gap: 8 },
  composerInput: { flex: 1, maxHeight: 110, backgroundColor: '#1E1E22' },
  card: ui.card,
  title: { color: '#fff', fontWeight: '800', fontSize: 18 },
  text: { color: '#F5F5F7', fontSize: 15 },
  author: { color: '#F6F6F8', fontWeight: '700', fontSize: 15 },
  input: { color: '#fff', borderColor: '#484851', borderWidth: 1, borderRadius: 10, minHeight: 44, padding: 10 },
  button: { ...ui.action, paddingHorizontal: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
