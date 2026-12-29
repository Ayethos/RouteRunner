import {backupChanges,readBackup} from './rideStorage';
import {releasePush,retryRemovals} from './pushRegistration';
import {sweepChat} from './chatState';
import PrivacyLink from './PrivacyLink';
import SafetyGate from './SafetyGate';
import {purgeRider} from './riderPrivacy';
import { SignatureLaunch, StaticLaunch } from './SignatureLaunch';
import {watchInbox} from './Inbox';
import { ink, ui, BackSurface, BackButton } from './Design';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, AccessibilityInfo, Alert, Animated, Easing, Image, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import Svg, { Circle, Defs, LinearGradient, Path, Polyline, Rect, Stop } from 'react-native-svg';

const AUTH_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() || "https://lnxnntzhuzsjultkkbsb.supabase.co").replace(/\/+$/, '');
const AUTH_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || "sb_publishable_TlVEfAPzSkCCbB8ex1el3w_8lip9_xE";
const configured = Boolean(AUTH_URL?.startsWith('https://') && AUTH_KEY?.startsWith('sb_publishable_'));
const GUEST_KEY = 'welcome-guest:v1';
const SESSION_KEY = 'routerunner.refresh.v1';
const purgePrefix = 'joyryde.pendingPurge:';
async function finishPurge(id) {
  await sweepChat(AsyncStorage,id,true);
  await purgeRider(AsyncStorage,SecureStore,FileSystem,id);
  await AsyncStorage.removeItem(purgePrefix+id);
}
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

async function authRequest(path, payload, token, method = 'POST') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${AUTH_URL}/auth/v1/${path}`, {
      method,
      headers: { apikey: AUTH_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = new Error('Account request failed');
      error.status = response.status;
      const details = await response.json().catch(() => ({}));
      error.code = details.error_code ?? response.headers.get('x-sb-error-code') ?? details.code;
      error.deliveryFailed = /error sending (?:a )?(?:confirmation )?email|email address.*not authorized/i.test(details.msg ?? details.message ?? '');
      throw error;
    }
    return response.status === 204 ? null : response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function roadBackupRequest(path, token, payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${AUTH_URL}/rest/v1/${path}`, {
      method: payload ? 'POST' : 'GET',
      headers: { apikey: AUTH_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Road backup request failed');
    return payload ? null : response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function isRoadBackup(backup) {
  return Array.isArray(backup.road_ids) && backup.road_ids.every((id) => typeof id === 'string') &&
    Array.isArray(backup.lines) && backup.lines.every((line) =>
      Array.isArray(line) && line.length > 1 && line.every((point) =>
        Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
        Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90));
}

function errorMessage(error) {
  if (error.code === 'email_address_not_authorized' || error.deliveryFailed) {
    return 'We couldn’t send the confirmation email. Try again later or continue as a guest.';
  }
  if (error.code === 'email_not_confirmed') return 'Confirm your email, then sign in again.';
  if (error.code === 'invalid_credentials') return 'That email or password didn’t match.';
  if (error.code === 'weak_password') return 'Choose a stronger password and try again.';
  if (error.status === 429) return 'Too many attempts. Wait a moment and try again.';
  return 'Account service unavailable. Check your connection or continue as a guest.';
}

export default function AccountGate(props) {
  const [showLaunch, setShowLaunch] = useState(true);
  const [canEnter, setCanEnter] = useState(false);
  const allowEntry = useCallback(() => setCanEnter(true), []);
  const dismiss = useCallback(() => setShowLaunch(false), []);
  return (
    <View style={styles.grow}>
      <AccountContent {...props} allowEntry={allowEntry} showLaunch={showLaunch} />
      {showLaunch && <SignatureLaunch ready={canEnter} onDone={dismiss} />}
    </View>
  );
}

function AccountContent({ children, backupActions, allowEntry, showLaunch }) {
  const [ready, setReady] = useState(false);
  const [guest, setGuest] = useState(false);
  const [session, setSession] = useState(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mode, setMode] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const writing = useRef(false);
  const refreshing=useRef(null),currentSession=useRef(session);
  currentSession.current=session;
  const user=session?.user?.id;
  useEffect(()=>{
    const clean=()=>{
      void retryRemovals(AsyncStorage,AUTH_URL,AUTH_KEY).catch(()=>{});
      if(user)void sweepChat(AsyncStorage,user).catch(()=>{});
    };
    clean();
    const listener=AppState.addEventListener('change',state=>{if(state==='active')clean()});
    return ()=>listener.remove();
  },[user]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const keys=await AsyncStorage.getAllKeys().catch(()=>[]);
      for (const key of keys.filter(k=>k.startsWith(purgePrefix))) {
        const id=key.slice(purgePrefix.length);
        if (/^[a-f0-9-]{36}$/i.test(id)) await finishPurge(id).catch(()=>{});
      }
      const entered = await AsyncStorage.getItem(GUEST_KEY).catch(() => null);
      if (mounted) setGuest(entered === 'yes');
      if (!configured) return;
      const refresh = await SecureStore.getItemAsync(SESSION_KEY, secureOptions);
      if (!refresh) return;
      try {
        const restored = await authRequest('token?grant_type=refresh_token', { refresh_token: refresh });
        await SecureStore.setItemAsync(SESSION_KEY, restored.refresh_token, secureOptions);
        if (mounted) setSession(restored);
      } catch (error) {
        if (error.status === 400 || error.status === 401 || error.status === 403) {
          await SecureStore.deleteItemAsync(SESSION_KEY, secureOptions).catch(() => {});
        }
        if (mounted) setMessage('Could not restore your sign-in. You can sign in again or continue as a guest.');
      }
    })().catch(() => {}).finally(() => { if (mounted) setReady(true); });
    return () => { mounted = false; };
  }, []);

  const accountData = useCallback(async (path, method, payload, refreshAllowed = true) => {
    const userId = session?.user?.id;
    if (!userId || !session?.access_token) throw new Error('Sign in again to continue.');
    const request = async (token) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(`${AUTH_URL}/rest/v1/${path}`, {
          method,
          headers: { apikey: AUTH_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
            Prefer: 'return=representation' },
          body: payload ? JSON.stringify(payload) : undefined,
          signal: controller.signal,
        });
        return { status: response.status, ok: response.ok, data: await response.json() };
      } finally {
        clearTimeout(timer);
      }
    };
    const check=()=>{
      if(currentSession.current?.user?.id!==userId)throw Error('Your account changed.');
      return currentSession.current.access_token;
    };
    const token=check();
    let result=await request(token);
    if (result.status===401 && refreshAllowed) {
      if(check()===token && !refreshing.current && !writing.current){
        writing.current=true;
        setBusy(true);
        refreshing.current=(async()=>{
          const refresh=await SecureStore.getItemAsync(SESSION_KEY,secureOptions);
          if(!refresh)throw Error('Sign in again to continue.');
          check();
          const next=await authRequest('token?grant_type=refresh_token',{refresh_token:refresh});
          if(next.user?.id!==userId)throw Error('Your account changed.');
          await SecureStore.setItemAsync(SESSION_KEY,next.refresh_token,secureOptions);
          currentSession.current=next;
          setSession(next);
        })().finally(()=>{
          refreshing.current=null;
          writing.current=false;
          setBusy(false);
        });
      }
      if(refreshing.current)await refreshing.current;
      if(check()!==token)result=await request(check());
    }
    check();
    return result;
  }, [session]);

  const requestHandle = useCallback(async (method = 'GET', handle) => {
    const userId = session?.user?.id;
    const filter = method === 'POST' ? '' : `&user_id=eq.${encodeURIComponent(userId)}`;
    const result = await accountData(`rider_handles?select=handle,changed_at${filter}`, method,
      method === 'GET' ? undefined : method === 'POST' ? { user_id: userId, handle } : { handle });
    if (!result.ok) {
      if (result.data?.message === 'profile_name_banned') throw new Error('That username contains banned words. Please try another.');
      if (result.data?.code === '23505') throw new Error('That username is already taken. Try another or reload your profile.');
      if (result.data?.message === 'handle_cooldown') throw new Error('You can change your username once every 30 days.');
      throw new Error('Could not access your username. Try again.');
    }
    const row = result.data?.[0] ?? null;
    if (method !== 'GET' && !row) throw new Error('Could not save your username. Reopen your profile and try again.');
    return row;
  }, [accountData, session?.user?.id]);

  const requestSocial = useCallback(async (action, args = {}) => {
    if (action.startsWith('dm:')) {
      const result = await accountData('rpc/friend_chat', 'POST', { op: action.slice(3), a: args });
      if (!result.ok) {
        const denied = result.data?.message === 'Friendship unavailable';
        if (/abusive language|photo cannot be shared/.test(result.data?.message)) throw new Error(result.data.message);
        const error = new Error(denied ? 'You can only message current friends.' : 'Could not sync messages. Please retry.');
        error.friendUnavailable = denied;
        throw error;
      }
      return result.data;
    }
    if(action.startsWith('activity:')){
      const result=await accountData('rpc/ride_activity','POST',{op:action.slice(9),a:args});
      if(!result.ok)throw Error(result.data?.message||'Unable to load activity');
      return result.data;
    }
    if (action === 'checkDisplayName') {
      const result = await accountData('rpc/check_rider_display_name', 'POST', args);
      if (!result.ok) throw new Error('Could not check your display name.');
      return result.data === true;
    }
    if (action.startsWith('reportReview:')) {
      const result = await accountData('rpc/rider_report_review', 'POST', {
        action: action.slice('reportReview:'.length),
        report_id: args?.report_id ?? null,
      });
      if (!result.ok) throw new Error('Report review is temporarily unavailable.');
      return result.data;
    }
    if (action.startsWith('encounter:')) {
      const type = action.slice('encounter:'.length);
      const result = await accountData('rpc/rider_encounters', 'POST', { action: type, args }, type !== 'sample');
      if (!result.ok) throw new Error('Rider encounters are temporarily unavailable.');
      return result.data;
    }
    if (action.startsWith('routePush:')) {
      const result = await accountData('rpc/rider_route_push', 'POST', {
        action: action.slice('routePush:'.length), push_token: args.token,
      });
      if (!result.ok) throw new Error('Route alerts are temporarily unavailable.');
      return result.data;
    }
    if (action.startsWith('routeNotice:')) {
      const result = await accountData('rpc/rider_route_notices', 'POST', { action: action.slice('routeNotice:'.length), args });
      if (!result.ok) throw new Error('Route notifications are temporarily unavailable.');
      return result.data;
    }
    if(action==='watchInbox')return watchInbox(AUTH_URL,AUTH_KEY,session,args);
    if(action.startsWith('extras:')){
      const result=await accountData('rpc/rider_extras','POST',{op:action.slice(7),a:args});
      if(!result.ok)throw Error(result.data?.message||'Unable to refresh');
      return result.data;
    }
    if (action === 'room:unread' || action === 'room:chat') {
      const result = await accountData(action === 'room:chat' ? 'rpc/rider_room_chat' : 'rpc/rider_room_unread', 'POST', args);
      if (!result.ok) throw new Error('Could not sync group chat.');
      return result.data;
    }
    if (action === 'room:avatars') {
      const result = await accountData('rpc/rider_room_avatar_previews', 'POST', {});
      if (!result.ok) throw new Error('Could not load group member photos.');
      return result.data;
    }
    if (action === 'room:memberProfiles') {
      const result = await accountData('rpc/rider_room_member_profiles', 'POST', args);
      if (!result.ok) throw new Error('Could not load group member profiles.');
      return result.data;
    }
    if (action.startsWith('room:')) {
      const result = await accountData('rpc/rider_rooms', 'POST', { action: action.slice(5), args });
      if (!result.ok) throw new Error(result.data?.message || 'Group request failed.');
      return result.data;
    }
    if (action.startsWith('liveGroup:')) {
      const type = action.slice('liveGroup:'.length);
      const result = await accountData('rpc/rider_live_group', 'POST', { action: type, args }, type !== 'sync');
      if (!result.ok) throw new Error('Live group riding is unavailable. Try again.');
      return result.data;
    }
    if (action.startsWith('groupRide:')) {
      const result = await accountData('rpc/rider_group_rides', 'POST', { action: action.slice('groupRide:'.length), args });
      if (result.data?.message === 'route_share_friend_required') throw new Error('You can only invite accepted friends.');
      if (result.data?.message === 'route_share_limit') throw new Error('You’ve reached the route sharing limit for today.');
      if (result.data?.message === 'group_ride_reply_closed') throw new Error('This ride has already departed.');
      if (result.data?.message === 'group_ride_invalid') throw new Error('Check the meetup, departure time and invitees.');
      if (!result.ok) throw new Error('Group rides are temporarily unavailable. Try again.');
      return result.data;
    }
    if (action.startsWith('sharedRoute:')) {
      const result = await accountData('rpc/rider_shared_routes', 'POST', { action: action.slice('sharedRoute:'.length), args });
      if (result.data?.message === 'route_share_friend_required') throw new Error('You can only send routes to accepted friends.');
      if (result.data?.message === 'route_share_limit') throw new Error('You’ve reached the route sharing limit for today.');
      if (result.data?.message === 'route_share_invalid') throw new Error('This route could not be shared.');
      if (!result.ok) throw new Error('Shared routes are temporarily unavailable. Try again.');
      return result.data;
    }
    if (action.startsWith('photo:')) {
      const result = await accountData('rpc/rider_photo_review', 'POST', { action: action.slice(6), args });
      if (!result.ok) throw new Error('Photo review is temporarily unavailable.');
      return result.data;
    }
    const profileCard = action === 'cards' || action === 'publishCard';
    const result = profileCard
      ? await accountData('rpc/rider_friend_cards', 'POST', { card: action === 'publishCard' ? args : null })
      : await accountData('rpc/rider_social', 'POST', { action, args }, action !== 'start' && action !== 'update');
    if (result.ok) return result.data;
    if (result.data?.message === 'social_handle_not_found') throw new Error('No rider found with that username.');
    if (result.data?.message === 'social_report_limit') throw new Error('You’ve reached the report limit for today.');
    if (result.data?.message === 'social_report_unavailable') throw new Error('This rider is no longer connected to your account.');
    if (result.data?.message === 'social_pending_limit') throw new Error('You have too many pending friend requests.');
    throw new Error('Friends are temporarily unavailable. Try again.');
  }, [accountData]);

  const enterAsGuest = async () => {
    if (writing.current) return;
    setGuest(true);
    setAccountOpen(false);
    setPassword('');
    setMode(null);
    await AsyncStorage.setItem(GUEST_KEY, 'yes').catch(() => {});
  };

  const submit = async () => {
    if (writing.current || !configured) return;
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || password.length < (mode === 'create' ? 8 : 1)) {
      setMessage(mode === 'create' ? 'Enter a valid email and a password of at least 8 characters.' : 'Enter your email and password.');
      return;
    }
    writing.current = true;
    setBusy(true);
    setNeedsConfirmation(false);
    setMessage('');
    try {
      const result = await authRequest(mode === 'create' ? 'signup' : 'token?grant_type=password', { email: address, password });
      setPassword('');
      if (!result?.refresh_token) {
        if (mode !== 'create') throw new Error('No active session');
        setMode('signIn');
        setNeedsConfirmation(true);
        setMessage('Already have an account? Sign in below or reset your password. If you’re new to JOYRYDE, check your inbox and spam folder for a confirmation email.');
        return;
      }
      await SecureStore.setItemAsync(SESSION_KEY, result.refresh_token, secureOptions);
      setSession(result);
      setAccountOpen(false);
      setMode(null);
    } catch (error) {
      if (mode === 'create' && ['user_already_exists', 'email_exists'].includes(error.code)) {
        setPassword('');
        setMode('signIn');
        setNeedsConfirmation(true);
        setMessage('Already have an account? Sign in below or reset your password. If you’re new to JOYRYDE, check your inbox and spam folder for a confirmation email.');
        return;
      }
      setNeedsConfirmation(error.code === 'email_not_confirmed');
      setMessage(errorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const recoverPassword = async () => {
    if (writing.current || !configured) return;
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setMessage('Enter your account email.');
      return;
    }
    writing.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (mode === 'forgot') {
        await authRequest('recover', { email: address });
        setMode('reset');
        setMessage('If an account exists, check your email for a reset code.');
        return;
      }
      if (!/^\d{6,10}$/.test(recoveryCode.trim()) || password.length < 8) {
        setMessage('Enter the email code and a new password of at least 8 characters.');
        return;
      }
      const recovery = await authRequest('verify', { email: address, token: recoveryCode.trim(), type: 'recovery' });
      if (!recovery?.access_token) throw new Error('No recovery session');
      await authRequest('user', { password }, recovery.access_token, 'PUT');
      await authRequest('logout?scope=global', {}, recovery.access_token).catch(() => {});
      setPassword('');
      setRecoveryCode('');
      setMode('signIn');
      setMessage('Password updated. Sign in with your new password.');
    } catch (error) {
      setMessage(error.code === 'otp_expired' || error.code === 'otp_disabled'
        ? 'This code is invalid or expired. Request another code.' : errorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const resendConfirmation = async () => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setMessage('');
    try {
      await authRequest('resend', { type: 'signup', email: email.trim() });
      setMessage('If the account still needs confirmation, check your inbox and spam folder for a new email.');
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const syncRoads = async (mode) => {
    if (writing.current || !session || !backupActions.current) return;
    const store = backupActions.current;
    if (!session.user?.id || store.owner !== session.user.id) return;
    writing.current = true;
    setBusy(true);
    setMessage('');
    try {
      const refresh = await SecureStore.getItemAsync(SESSION_KEY, secureOptions);
      if (!refresh) throw new Error('Session unavailable');
      const refreshed = await authRequest('token?grant_type=refresh_token', { refresh_token: refresh });
      if (refreshed.user?.id !== store.owner || backupActions.current !== store) throw Error('Account changed');
      await SecureStore.setItemAsync(SESSION_KEY, refreshed.refresh_token, secureOptions);
      setSession(refreshed);
      const backup=await readBackup(offset=>{
        if(backupActions.current!==store)throw Error('Account changed');
        return roadBackupRequest('rpc/road_backup_page?start_at='+offset,refreshed.access_token);
      });
      const remote=backup??{lines:[],road_ids:[]};
      if(!isRoadBackup(remote))throw Error('Invalid backup');
      let uploaded=false;
      if(mode==='sync'){
        const local=await store.read();
        for(const delta of backupChanges(local,remote)){
          if(backupActions.current!==store)throw Error('Account changed');
          await roadBackupRequest('rpc/merge_road_backup',refreshed.access_token,delta);
          uploaded=true;
        }
      }
      if (!backup && !uploaded) return setMessage('This account has no road backup yet.');
      if(backupActions.current!==store)throw Error('Account changed');
      await store.restore(remote);
      setMessage(mode==='sync' ? 'Unlocked roads synced with your account.' : 'Unlocked roads restored and merged with this phone’s map.');
    } catch (error) {
      setMessage(error.message==='Finish recording first' ? 'Finish recording before syncing your roads.' :
        'Could not finish syncing. Check your connection and retry. Your local roads are kept.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const signOut = async () => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    try {
      await releasePush(AsyncStorage,session.user.id,requestSocial);
      void retryRemovals(AsyncStorage,AUTH_URL,AUTH_KEY).catch(()=>{});
      await SecureStore.deleteItemAsync(SESSION_KEY, secureOptions);
      if (session?.access_token) await authRequest('logout?scope=local', {}, session.access_token).catch(() => {});
      currentSession.current=null;
      setSession(null);
      await enterGuestAfterSignOut();
    } catch {
      Alert.alert('Could not sign out', 'Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const confirmDelete = () => {
    Alert.alert('Delete your JOYRYDE account?',
      'This permanently removes your account, messages, activity and cloud backup. Your rides, saved places, routes, photos and discoveries for this account will also be removed from this phone. Guest data stays separate.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete account', style: 'destructive', onPress: deleteAccount },
      ]);
  };

  const deleteAccount = async () => {
    if (writing.current || !session?.user?.id) return;
    writing.current = true;
    setBusy(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);
    try {
      const active = await AsyncStorage.multiGet(['active-ride:v1','pending-ride-save:v1']);
      if (active.some(([,raw])=>raw && JSON.parse(raw).owner==='trail:account:v1:'+session.user.id)) {
        setMessage('Finish and save your ride before deleting your account.');
        return;
      }
      const refresh = await SecureStore.getItemAsync(SESSION_KEY, secureOptions);
      if (!refresh) throw new Error('Session unavailable');
      const refreshed = await authRequest('token?grant_type=refresh_token', { refresh_token: refresh });
      if (refreshed.user?.id !== session.user.id) throw Error('Account changed');
      await SecureStore.setItemAsync(SESSION_KEY, refreshed.refresh_token, secureOptions);
      setSession(refreshed);
      const response = await fetch(`${AUTH_URL}/functions/v1/delete-account`, {
        method: 'POST',
        headers: { apikey: AUTH_KEY, Authorization: `Bearer ${refreshed.access_token}` },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Deletion request failed');
      const id = session.user.id;
      await AsyncStorage.setItem(purgePrefix+id,'1').catch(()=>{});
      setSession(null);
      await SecureStore.deleteItemAsync(SESSION_KEY, secureOptions).catch(() => {});
      const complete = await finishPurge(id).then(()=>true,()=>false);
      await enterGuestAfterSignOut();
      Alert.alert('Account deleted', complete ? 'Your account and its local riding data have been removed.'
        : 'Your account was deleted. Some local files could not be removed. They remain separate from Guest. Contact support for help.');
    } catch {
      setMessage('Could not confirm account deletion. Try again or sign back in to check your account.');
    } finally {
      clearTimeout(timeout);
      writing.current = false;
      setBusy(false);
    }
  };

  const enterGuestAfterSignOut = async () => {
    setEmail(''); setPassword(''); setRecoveryCode(''); setNeedsConfirmation(false);
    // A rider who declined the notice returns to the welcome screen.
    setGuest(accountOpen);
    setMode(null);
    setAccountOpen(false);
    setMessage('');
    if (accountOpen) await AsyncStorage.setItem(GUEST_KEY, 'yes').catch(() => {});
    else await AsyncStorage.removeItem(GUEST_KEY).catch(() => {});
  };

  const openAccount = () => { setMode(null); setMessage(''); setAccountOpen(true); };
  const selectMode = (next) => { setMode(next); setRecoveryCode(''); setNeedsConfirmation(false); setMessage(''); setPassword(''); };
  const goBack = () => {
    if (busy) return;
    if (mode) selectMode(mode === 'reset' || mode === 'forgot' ? 'signIn' : null);
    else { setPassword(''); setAccountOpen(false); }
  };
  useEffect(() => {
    if (ready && !session && !guest) allowEntry();
  }, [ready, session, guest, allowEntry]);
  const welcome = (returnToNotice) => (
    <BackSurface hardware onBack={returnToNotice || (accountOpen || mode ? goBack : null)}>
    <SafeAreaView style={styles.screen}>
      {!session && <DiscoveryBackdrop />}
      {(returnToNotice || accountOpen || mode) && <BackButton disabled={busy} onPress={returnToNotice || goBack} />}
      <KeyboardAvoidingView style={styles.grow} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Image source={require('./icon.png')} style={[styles.icon, !session && !mode && styles.heroIcon]} />
          <Text accessibilityRole="header" style={styles.title}>{session ? 'Your account' : 'Welcome to JOYRYDE'}</Text>
          {session ? (
            <>
              <Text style={styles.detail}>{session.user?.email ?? 'Signed in'}</Text>
              {returnToNotice ? (
                <Action primary disabled={busy} label="Review safety notice" onPress={returnToNotice} />
              ) : (
                <>
                  <Text style={styles.detail}>Sync merges unlocked road shapes and IDs with your account. Sync on each phone to get the latest map. Ride history stays on this phone.</Text>
                  <Action primary label="Sync unlocked roads" disabled={busy} onPress={() => syncRoads('sync')} />
                  <Action label="Restore unlocked roads" disabled={busy} onPress={() => syncRoads('restore')} />
                </>
              )}
              {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}
              {!returnToNotice && <Text style={styles.detail}>Use Friends and Routes to connect with riders and share plans.</Text>}
              <Action label={busy ? 'Signing out…' : 'Sign out'} disabled={busy} onPress={signOut} />
              <Action destructive label="Delete account" disabled={busy} onPress={confirmDelete} />
            </>
          ) : (
            <>
              <Text style={styles.detail}>Ride, navigate and unlock roads straight away. Sign in to add friends, share routes and back up unlocked roads.</Text>
              {!configured && <Text style={styles.detail}>Accounts are unavailable in this build. You can still explore as a guest.</Text>}
              {mode === 'forgot' || mode === 'reset' ? (
                <>
                  <Text style={styles.detail}>Reset your password</Text>
                  <TextInput accessibilityLabel="Email" value={email} onChangeText={setEmail} editable={!busy && mode === 'forgot'}
                    style={styles.input} placeholder="Email" placeholderTextColor="#a0a0a8" keyboardType="email-address"
                    autoCapitalize="none" autoCorrect={false} autoComplete="email" />
                  {mode === 'reset' && (
                    <>
                      <TextInput accessibilityLabel="Email reset code" placeholder="Email reset code" placeholderTextColor="#a0a0a8"
                        value={recoveryCode} onChangeText={setRecoveryCode} editable={!busy} maxLength={10}
                        keyboardType="number-pad" autoComplete="one-time-code" style={styles.input} />
                      <TextInput accessibilityLabel="New password" placeholder="New password" placeholderTextColor="#a0a0a8"
                        value={password} onChangeText={setPassword} editable={!busy} secureTextEntry autoComplete="new-password" style={styles.input} />
                    </>
                  )}
                  <Action primary label={mode === 'forgot' ? 'Send reset code' : 'Update password'} disabled={busy} onPress={recoverPassword} />
                  {mode === 'reset' && <Action label="Request another code" disabled={busy} onPress={() => selectMode('forgot')} />}
                </>
              ) : mode ? (
                <>
                  <TextInput accessibilityLabel="Email" placeholder="Email" value={email} onChangeText={(value) => { setEmail(value); setNeedsConfirmation(false); }}
                    editable={!busy} style={styles.input} placeholderTextColor="#a0a0a8" keyboardType="email-address"
                    autoCapitalize="none" autoCorrect={false} autoComplete="email" />
                  <TextInput accessibilityLabel="Password" placeholder="Password" value={password} onChangeText={setPassword}
                    editable={!busy} style={styles.input} placeholderTextColor="#a0a0a8" secureTextEntry
                    autoComplete={mode === 'create' ? 'new-password' : 'current-password'} />
                  <Action primary disabled={busy} label={busy ? 'Please wait…' : mode === 'create' ? 'Create free account' : 'Sign in'} onPress={submit} />
                  {mode === 'signIn' && <Action label="Forgot password?" disabled={busy} onPress={() => selectMode('forgot')} />}
                  {mode === 'signIn' && needsConfirmation && (
                    <Action label="Resend confirmation email" disabled={busy} onPress={resendConfirmation} />
                  )}
                  <Action label={mode === 'create' ? 'Already have an account? Sign in' : 'Create a free account'}
                    disabled={busy} onPress={() => selectMode(mode === 'create' ? 'signIn' : 'create')} />
                </>
              ) : (
                <>
                  {!accountOpen && <Action primary disabled={busy} label="Try JOYRYDE" onPress={enterAsGuest} />}
                  <Action disabled={!configured} label="Sign in" onPress={() => selectMode('signIn')} />
                  <Action disabled={!configured} label="Create free account" onPress={() => selectMode('create')} />
                </>
              )}
              {message ? <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text> : null}
              {!accountOpen && mode && <Action disabled={busy} label="Try JOYRYDE as a guest" onPress={enterAsGuest} />}
            </>
          )}
          <PrivacyLink />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
    </BackSurface>
  );
  if (!ready) return null;
  if (!guest && !session) return welcome();
  const leaveGuest = () => {
    setGuest(false);
    setAccountOpen(false);
    selectMode(null);
    void AsyncStorage.removeItem(GUEST_KEY).catch(() => {});
  };
  return (
    <>
      <SafetyGate key={user ?? 'guest'} user={user ?? null} request={accountData}
        account={welcome} onGuestExit={leaveGuest} allowEntry={allowEntry} showLaunch={showLaunch}>
        {finishRecovery => user ? (
          <RequiredHandle allowEntry={allowEntry} showLaunch={showLaunch} accountId={user} requestHandle={requestHandle}>
            {children(openAccount, user, requestHandle, requestSocial, finishRecovery)}
          </RequiredHandle>
        ) : children(openAccount, null, requestHandle, requestSocial, finishRecovery)}
      </SafetyGate>
      {accountOpen && <View style={styles.accountOverlay} accessibilityViewIsModal>{welcome()}</View>}
    </>
  );
}

function RequiredHandle({ accountId, requestHandle, children, allowEntry, showLaunch }) {
  const handleCacheKey = `verified-handle:v1:${accountId}`;
  const [stage, setStage] = useState('loading');
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const request = useRef(requestHandle);
  request.current = requestHandle;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      const verified = await AsyncStorage.getItem(handleCacheKey).catch(() => null);
      if (!active) return;
      if (verified === 'yes') {
        setStage('ready');
        return;
      }
      const record = await request.current();
      if (!active) return;
      if (record?.handle) {
        void AsyncStorage.setItem(handleCacheKey, 'yes').catch(() => {});
        setStage('ready');
      } else {
        setStage('choose');
      }
    })().catch(() => {
      if (active) setStage('failed');
    });
    return () => { active = false; };
  }, [attempt, handleCacheKey]);

  const claim = async () => {
    if (saving.current) return;
    const handle = draft.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) {
      setMessage('Use 3–24 letters, numbers or underscores.');
      return;
    }
    saving.current = true;
    setBusy(true);
    setMessage('');
    try {
      await request.current('POST', handle);
      await AsyncStorage.setItem(handleCacheKey, 'yes').catch(() => {});
      setStage('ready');
    } catch (error) {
      setMessage(error.message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    if (stage !== 'loading') allowEntry();
  }, [stage, allowEntry]);
  if (stage === 'ready') return children;
  if (stage === 'loading') {
    return showLaunch ? null : <StaticLaunch />;
  }
  return (
    <SafeAreaView style={styles.screen} accessibilityViewIsModal>
      <KeyboardAvoidingView style={styles.grow} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Image source={require('./icon.png')} style={styles.icon} />
          <Text accessibilityRole="header" style={styles.title}>{stage === 'failed' ? 'Could not load profile' : 'Choose your @username'}</Text>
          {stage === 'failed' ? <Text style={styles.detail}>We couldn’t check your username. Check your connection and try again.</Text>
            : <>
              <Text style={styles.detail}>Pick a unique handle for JOYRYDE. You can change it once every 30 days.</Text>
              <TextInput accessibilityLabel="Username" placeholder="@username" placeholderTextColor="#a0a0a8"
                value={draft} onChangeText={setDraft} autoCapitalize="none" autoCorrect={false}
                editable={!busy} maxLength={25} style={styles.input} />
              <Action primary label={busy ? 'Saving…' : 'Claim username'} disabled={busy || !draft.trim()} onPress={claim} />
              {!!message && <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
            </>}
          {(stage === 'failed' || (stage === 'choose' && message && !busy)) && (
            <Action label="Check again" onPress={() => {
              setMessage('');
              setStage('loading');
              setAttempt((value) => value + 1);
            }} />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const AnimatedRoad = Animated.createAnimatedComponent(Polyline);
const ROADS = [
  { color: '#F5F5FA', nodes: [[180, 180], [157, 150], [109, 144], [75, 118], [33, 119], [0, 92]] },
  { color: '#FF2D95', nodes: [[180, 180], [217, 153], [229, 111], [273, 92], [287, 53], [323, 29], [387, 24]] },
  { color: '#F5F5FA', nodes: [[180, 180], [219, 189], [249, 221], [291, 217], [317, 247], [384, 259]] },
  { color: '#FF7AB8', nodes: [[180, 180], [162, 216], [126, 236], [107, 277], [65, 287], [30, 325]] },
  { color: '#F5F5FA', nodes: [[180, 180], [190, 142], [164, 106], [172, 63], [139, 40], [130, 0]] },
  { color: '#FF2D95', nodes: [[180, 180], [192, 220], [173, 263], [186, 308], [175, 360], [210, 391]] },
].map(({ color, nodes }) => ({
  color,
  points: nodes.map((point) => point.join(',')).join(' '),
  length: Math.ceil(nodes.slice(1).reduce((total, [x, y], index) =>
    total + Math.hypot(x - nodes[index][0], y - nodes[index][1]), 0)),
}));

function DiscoveryBackdrop() {
  const progress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let active = true;
    let reveal;
    const setMotion = (reduceMotion) => {
      if (!active) return;
      reveal?.stop();
      if (reduceMotion) {
        progress.setValue(1);
        return;
      }
      progress.setValue(0);
      reveal = Animated.timing(progress, {
        toValue: 1, duration: 3600, easing: Easing.inOut(Easing.quad), useNativeDriver: false,
      });
      reveal.start();
    };
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduceMotion) => {
      receivedChange = true;
      setMotion(reduceMotion);
    });
    AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
      if (!receivedChange) setMotion(reduceMotion);
    }).catch(() => {});
    return () => {
      active = false;
      reveal?.stop();
      subscription.remove();
    };
  }, [progress]);

  return (
    <View pointerEvents="none" accessible={false} accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants" style={styles.backdrop}>
      <Svg width="100%" height="100%" viewBox="0 0 360 760" preserveAspectRatio="xMidYMin slice">
        <Defs>
          <LinearGradient id="welcomeScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#111114" stopOpacity={0.04} />
            <Stop offset="0.25" stopColor="#111114" stopOpacity={0.2} />
            <Stop offset="0.53" stopColor="#111114" stopOpacity={0.96} />
            <Stop offset="1" stopColor="#111114" stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Path d="M-20 166L54 167L96 189L151 181L205 203L260 185L310 190L385 154 M7 48L91 58L111 95L165 107L223 70L271 70L314 93L371 88 M-20 255L43 229L96 246L145 215L195 237L262 264L304 252L375 278 M72 -12L68 67L99 112L85 158L102 218L68 279L83 352 M231 -14L206 43L226 81L228 112L262 151L250 222L270 275L249 357 M331 -8L317 61L339 99L319 143L339 201L317 247L323 310 M15 318L74 340L143 316L196 348L254 340L322 363L379 343" stroke="#33333B" strokeWidth={1.8} fill="none" />
        {ROADS.map(({ points, length, color }, index) => (
          <React.Fragment key={points}>
            <Polyline points={points} stroke="#41414C" strokeWidth={2.4} fill="none" />
            <AnimatedRoad points={points} stroke={color} strokeWidth={2.8} strokeLinecap="round"
              strokeLinejoin="round" fill="none" strokeDasharray={[length, length]}
              strokeDashoffset={progress.interpolate({
                inputRange: [index * 0.06, 0.64 + index * 0.06],
                outputRange: [length, 0], extrapolate: 'clamp',
              })} />
          </React.Fragment>
        ))}
        <Circle cx={180} cy={180} r={7} fill="#FF2D95" stroke="#FFF" strokeWidth={2} />
        <Rect width="100%" height="100%" fill="url(#welcomeScrim)" />
      </Svg>
    </View>
  );
}

function Action({ label, onPress, primary, destructive, disabled }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={[styles.action, primary && !destructive && styles.primary, disabled && styles.disabled]}>
      <Text style={[styles.actionText, primary && styles.primaryText, destructive && styles.destructive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  accountOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 30 },
  screen: { flex: 1, backgroundColor: ink.canvas },
  backdrop: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  heroIcon: { marginTop: 74 },
  grow: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 14 },
  icon: { width: 76, height: 76, borderRadius: 18, marginBottom: 6 },
  title: { color: '#fff', fontSize: 35, fontWeight: '800' },
  detail: ui.detail,
  action: ui.action,
  primary: ui.primary,
  disabled: { opacity: 0.5 },
  destructive: { color: '#ff7b85' },
  actionText: { color: '#fff', fontWeight: '800', fontSize: 16, textAlign: 'center' },
  primaryText: { color: '#111114' },
  message: { color: '#ff9bc8', fontSize: 15, lineHeight: 21 },
  input: { minHeight: 50, borderRadius: 12, borderWidth: 1, borderColor: '#4d4d57', padding: 12, color: '#fff', fontSize: 16 },
});
