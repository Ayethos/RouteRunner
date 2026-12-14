import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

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

export function FriendsPanel({ requestSocial, onIncomingCount, renderProfileCard, onSupport, onSharedRoutes, unreadRoutes }) {
  const [handle, setHandle] = useState('');
  const [handleFocused, setHandleFocused] = useState(false);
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
      if (action === 'request') setHandle('');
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
  if (canReviewPhotos && showReportInbox) {
    return <ReportInbox requestSocial={requestSocial} onBack={() => setShowReportInbox(false)} />;
  }
  if (canReviewPhotos && showPhotoQueue) {
    return <PhotoModerationPanel requestSocial={requestSocial} onBack={() => {
      setShowPhotoQueue(false);
      void change();
    }} />;
  }
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
      <View style={styles.addCard}>
        <Text accessibilityRole="header" style={styles.profileName}>Add a friend</Text>
        <TextInput accessibilityLabel="Friend username" placeholder="Enter @username" placeholderTextColor="#d4c6d9"
          autoCapitalize="none" autoCorrect={false} maxLength={25} value={handle} onChangeText={setHandle}
          onFocus={() => setHandleFocused(true)} onBlur={() => setHandleFocused(false)}
          returnKeyType="send" onSubmitEditing={sendRequest}
          style={[styles.input, handleFocused && styles.inputFocused]} />
        <FriendAction label="Send request" primary disabled={!canSend} onPress={sendRequest} />
        <Text style={styles.detail}>Accepted friends can see your profile card and your live pin when you share a ride.</Text>
        {message ? <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text> : null}
      </View>
      <FriendAction label={unreadRoutes ? `Routes & group rides · ${unreadRoutes} unread` : 'Routes & group rides'} onPress={onSharedRoutes} />
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.profileName}>Friends and requests</Text>
      </View>
      {!busy && !rows.length && !message && <Text style={styles.detail}>No friends or requests yet.</Text>}
      {rows.map((row) => {
        const accepted = row.status === 'friend';
        const card = accepted ? cards.get(row.user_id) : null;
        const name = card?.display_name || '';
        const handleLabel = `@${row.handle}`;
        return (
          <View key={row.user_id} style={card ? styles.sharedCard : styles.card}>
            {card ? renderProfileCard(card, row.handle) : <View style={styles.identity}>
              <View style={styles.avatar} accessible={false}>
                <Text style={styles.avatarLetter}>{Array.from(name || row.handle)[0].toUpperCase()}</Text>
              </View>
              <View style={styles.identityCopy}>
                <Text style={styles.profileName} numberOfLines={2}>{name || handleLabel}</Text>
                {name ? <Text style={styles.detail}>{handleLabel}</Text> : null}
                {!accepted && <Text style={styles.detail}>{row.status === 'incoming' ? 'Friend request' : 'Request sent'}</Text>}
              </View>
            </View>}
            <View style={styles.actions}>
              {row.status === 'incoming' && <FriendAction label="Accept" disabled={busy}
                onPress={() => change('accept', { user_id: row.user_id })} />}
              <FriendAction destructive label={accepted ? 'Remove' : row.status === 'incoming' ? 'Decline' : 'Cancel request'}
                disabled={busy} onPress={() => change('remove', { user_id: row.user_id })} />
              <FriendAction label="Report" disabled={busy} onPress={() => { setReporting(row.user_id); setCustomReport(null); }} />
              <FriendAction destructive label="Block" disabled={busy} onPress={() => {
                Alert.alert(`Block @${row.handle}?`, 'This removes the connection. You can unblock them from the Friends tab.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Block', style: 'destructive', onPress: () => change('block', { user_id: row.user_id }) },
                ]);
              }} />
            </View>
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
      <FriendAction label={busy ? 'Working…' : 'Refresh friends'} disabled={busy} onPress={() => change()} />
      {canReviewPhotos && <FriendAction label="Report inbox" onPress={() => setShowReportInbox(true)} />}
      {canReviewPhotos && <FriendAction label="Review profile photos" onPress={() => setShowPhotoQueue(true)} />}
      {onSupport && <FriendAction label="Contact support" onPress={onSupport} />}
      <Text accessibilityRole="header" style={styles.profileName}>Blocked riders</Text>
      {!blocked.length && <Text style={styles.detail}>No blocked riders.</Text>}
      {blocked.map((row) => (
        <View key={row.user_id} style={[styles.card, styles.identity]}>
          <Text style={[styles.name, styles.identityCopy]}>@{row.handle}</Text>
          <FriendAction label="Unblock" disabled={busy} onPress={() => change('unblock', { user_id: row.user_id })} />
        </View>
      ))}
    </ScrollView>
  );
}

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
      <FriendAction label="Back to Friends" onPress={onBack} />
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
      <FriendAction label="Back to Friends" onPress={onBack} />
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
  reviewPhoto: { width: 160, height: 160, alignSelf: 'center', borderRadius: 12, backgroundColor: '#201923' },
  list: { padding: 16, gap: 12 },
  card: { backgroundColor: 'rgba(45,35,56,0.64)', padding: 14, borderRadius: 20, gap: 10,
    borderWidth: 1, borderColor: 'rgba(235,215,255,0.22)' },
  sharedCard: { gap: 8 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  identityCopy: { flex: 1, gap: 3 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(208,154,255,0.16)', borderWidth: 1, borderColor: 'rgba(208,154,255,0.4)' },
  avatarLetter: { color: '#f4e5ff', fontSize: 19, fontWeight: '800' },
  profileName: { color: '#fff', fontSize: 18, fontWeight: '800' },
  detail: { color: '#ddd4e0', fontSize: 14 },
  name: { color: '#fff', fontWeight: '700', fontSize: 15 },
  addCard: { backgroundColor: 'rgba(68,45,72,0.88)', borderColor: '#9b6d99', borderWidth: 1,
    borderRadius: 20, padding: 14, gap: 10 },
  input: { backgroundColor: '#201923', color: '#fff', borderRadius: 12, padding: 12, fontSize: 16,
    minHeight: 48, borderWidth: 1, borderColor: '#b49ab8' },
  reportInput: { minHeight: 96, textAlignVertical: 'top' },
  inputFocused: { borderColor: '#ff8bd0' },
  primary: { backgroundColor: '#ff8bd0' },
  primaryText: { color: '#281125' },
  primaryDisabled: { backgroundColor: '#624963' },
  sectionHeader: { borderTopWidth: 1, borderTopColor: '#69566e', marginTop: 6, paddingTop: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  button: { backgroundColor: 'rgba(100,72,105,0.45)', alignSelf: 'flex-start', padding: 12, borderRadius: 12, minHeight: 44 },
  destructive: { color: '#ff7b85' },
  disabled: { opacity: 0.5 },
});
