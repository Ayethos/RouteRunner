import {display} from './display';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  Pressable,
  TextInput,
  Image,
  Share,
  Alert,
  PanResponder,
  Animated,
  Keyboard, Modal, SafeAreaView,
} from 'react-native';
import * as Picker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { ink, ui, feedback } from './Design';

export const toolsFor =
  (request, room) =>
  (op, args = {}) =>
    request('room:plus:' + op, { room, ...args });
export function Button({ label, onPress, disabled, primary }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [ui.action, primary && ui.primary, (pressed || disabled) && { opacity: 0.5 }]}
    >
      <Text style={[ui.label, primary && { color: ink.onAccent }]}>{label}</Text>
    </Pressable>
  );
}
export async function pickImage(icon = false) {
  const selected = await Picker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: icon,
    aspect: [1, 1],
  });
  if (selected.canceled) return;
  const a = selected.assets[0];
  for (const max of icon ? [256, 144] : [1080, 720, 480]) {
    const resize = a.width > a.height ? { width: Math.min(a.width, max) } : { height: Math.min(a.height, max) };
    const img = await manipulateAsync(a.uri, [{ resize }], {
      format: SaveFormat.JPEG,
      compress: 0.66,
      base64: true,
    });
    if (img.base64 && img.base64.length <= (icon ? 48000 : 220000)) return img.base64;
  }
  throw Error('Choose a smaller image.');
}
export function Photo({ id, api }) {
  const [data, set] = useState(null);
  const [error, fail] = useState(false);
  const [expanded, expand] = useState(false);
  useEffect(() => {
    let alive = true;
    api('photo', { message: id })
      .then((v) => {
        if (alive) set(v);
      })
      .catch(() => {
        if (alive) fail(true);
      });
    return () => {
      alive = false;
    };
  }, [id]);
  if (!data) return <Text style={ui.detail}>{error ? 'Image unavailable' : 'Loading photo…'}</Text>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="View full photo" onPress={() => expand(!expanded)}>
      <Image
        resizeMode="contain"
        style={{
          width:168,
          height:144,
          borderRadius: 12,
          backgroundColor: ink.canvas,
        }}
        source={{ uri: 'data:image/jpeg;base64,' + data }}
      />
      {expanded&&<Modal onRequestClose={()=>expand(false)} animationType="fade">
      <SafeAreaView style={{flex:1,backgroundColor:'black'}}>
        <Image resizeMode="contain" style={{flex:1}} source={{uri:'data:image/jpeg;base64,'+data}}/>
        <Button label="Close" onPress={()=>expand(false)}/>
      </SafeAreaView></Modal>}
    </Pressable>
  );
}
export function GroupSettings({ details, member, api, refresh, exit }) {
  const [draft, edit] = useState(null),
    [open, toggle] = useState(false),
    [busy, lock] = useState(false);
  const execute = async (op, args = {}, after) => {
    if (busy) return;
    lock(true);
    try {
      const result = await api(op, args);
      refresh();
      feedback();
      after?.(result);
    } catch (e) {
      Alert.alert('Couldn’t update group', e.message);
    } finally {
      lock(false);
    }
  };
  const manager = details.owner || details.prefs?.admin;
  const manage = (op, label, args = {}) =>
    Alert.alert(label, '@' + member.handle, [
      { text: 'Cancel' },
      {
        text: 'Confirm',
        onPress: () =>
          execute(op, { handle: member.handle, ...args }, (res) => {
            if (res === 'pending') Alert.alert('Vote saved', 'All members must select the same owner.');
            if (op === 'remove') exit();
          }),
      },
    ]);
  if (member)
    return (
      <>
        <Text style={ui.detail}>{member.owner ? 'Owner' : member.admin ? 'Admin' : 'Member'}</Text>
        {details.unowned && member.accepted && (
          <Button
            label="Vote for owner"
            disabled={busy}
            onPress={() => manage('vote', 'Nominate this owner?')}
          />
        )}
        {!member.self && !member.owner && (
          <>
            {details.owner && member.accepted && (
              <>
                <Button
                  label={member.admin ? 'Remove admin rights' : 'Make admin'}
                  disabled={busy}
                  onPress={() => manage('role', 'Change permissions?', { admin: !member.admin })}
                />
                <Button
                  label="Transfer ownership"
                  disabled={busy}
                  onPress={() => manage('transfer', 'Give up ownership to this rider?')}
                />
              </>
            )}
            {manager && (!member.admin || details.owner) && (
              <Button
                label="Remove from group"
                disabled={busy}
                onPress={() => manage('remove', 'Remove rider?')}
              />
            )}
          </>
        )}
      </>
    );
  const prefs = details.prefs || {};
  return (
    <>
      {details.description && <Text style={ui.detail}>{details.description}</Text>}
      {details.unowned && (
        <Text style={ui.detail}>Choose a member to vote for an owner. Everyone must agree.</Text>
      )}
      <Button label={open ? 'Done' : 'Group settings'} onPress={() => toggle(!open)} />
      {open && (
        <>
          {manager && (
            <>
              <TextInput
                placeholder="Group description"
                placeholderTextColor={ink.muted}
                style={[ui.action, { color: ink.text }]}
                multiline
                maxLength={240}
                value={draft ?? details.description ?? ''}
                onChangeText={edit}
              />
              {draft !== null && (
                <Button
                  label="Save description"
                  disabled={busy}
                  onPress={() => execute('manage', { description: draft }, () => edit(null))}
                />
              )}
              <Button
                label="Choose group picture"
                disabled={busy}
                onPress={async () => {
                  try {
                    const photo = await pickImage(true);
                    if (photo) await execute('picture', { photo });
                  } catch (e) {
                    Alert.alert('Photo unavailable', e.message);
                  }
                }}
              />
              <Button label="Remove group picture" disabled={busy} onPress={() => execute('picture')} />
              <Button
                label="Share one-use invite link"
                disabled={busy}
                onPress={() =>
                  Alert.alert(
                    'Invite a rider?',
                    'Anyone with this link can join and read group chat. It expires in 24 hours and replaces the previous link.',
                    [
                      { text: 'Cancel' },
                      {
                        text: 'Create link',
                        onPress: () =>
                          execute('link', {}, (token) =>
                            Share.share({ message: 'Join my JOYRYDE group: joyryde://join/' + token }).catch(
                              () => {},
                            ),
                          ),
                      },
                    ],
                  )
                }
              />
            </>
          )}
          <Button
            disabled={busy}
            label={prefs.muted ? 'Unmute notifications' : 'Mute notifications'}
            onPress={() => execute('prefs', { muted: !prefs.muted })}
          />
          <Button
            disabled={busy}
            label={prefs.archived ? 'Unarchive' : 'Archive & silence'}
            onPress={() => execute('prefs', { archived: !prefs.archived }, exit)}
          />
        </>
      )}
    </>
  );
}

export function SwipeReply({ item, children, onReply }) {
  const x = useRef(new Animated.Value(0)).current;
  const reset = () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start();
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          !!item.id && g.x0 > 26 && g.dx > 12 && Math.abs(g.dy) < g.dx / 2,
        onPanResponderMove: (_, g) => x.setValue(Math.min(70, Math.max(0, g.dx))),
        onPanResponderRelease: (_, g) => {
          reset();
          if (g.dx > 52) {
            feedback();
            onReply(item);
          }
        },
        onPanResponderTerminate: reset,
      }),
    [item.id, item.body, onReply],
  );
  return (
    <Animated.View {...responder.panHandlers} style={{ transform: [{ translateX: x }] }}>
      {children}
    </Animated.View>
  );
}
export function Results({ request, session, summary, pending, recording }) {
  const { room, revision } = session;
  const api = toolsFor(request, room);
  const [data, set] = useState(null),
    [error, fail] = useState(''),
    [busy, lock] = useState(false);
  const load = () =>
    api('results', { revision, recording })
      .then((v) => {
        set(v);
        fail('');
      })
      .catch((e) => fail(e.message));
  useEffect(() => {
    load();
  }, [room, revision, recording]);
  const run = async (task) => {
    lock(true);
    try {
      await task();
      await load();
    } catch (e) {
      fail(e.message);
    } finally {
      lock(false);
    }
  };
  // An individual ride can outlive access to its shared recap.
  if (error === 'Group membership required') return null;
  const people = data?.people || [];
  if (!people.length)
    return (
      <Text style={ui.detail}>{error || (data ? 'No group ride recorded yet.' : 'Loading group recap…')}</Text>
    );
  const reported = people.filter((p) => p.metres != null);
  const sum = (k) => reported.reduce((n, p) => n + (p[k] || 0), 0);
  const start = Math.min(...people.map((p) => Date.parse(p.started)));
  const end = Math.max(...people.map((p) => Date.parse(p.ended || p.started)));
  const me = people.find((p) => p.own);
  const previous = data.segment;
  const ambiguous = data.legacy && !previous;
  const contribute = replace => run(() => api('contribute', {
    revision, recording, replace_legacy:replace,
    metres:Math.round(session.metres), roads:session.roads,
  }));
  return (
    <View style={ui.card}>
      <Text style={ui.title}>Group recap · {new Date(start).toLocaleDateString()}</Text>
      <Text style={{ color: ink.live, fontWeight: '800', fontSize: 21 }}>
        {display.distance(sum('metres'))} combined
      </Text>
      <Text style={ui.detail}>
        {sum('roads')} rider unlocks · {reported.length}/{people.length} shared ·{' '}
        {people.every((p) => p.ended) ? 'Complete · ' + Math.ceil((end - start) / 60000) + ' min' : 'In progress'}
      </Text>
      {reported.length>=2 && (sum('metres')>=100000||sum('roads')>=100) &&
        <Text style={{color:ink.navigation,fontWeight:'700'}}>{[sum('metres')>=100000&&display.describe('Century crew · 100 km together'),sum('roads')>=100&&'Trailblazers · 100 rider unlocks'].filter(Boolean).join('\n')}</Text>}
      {people.map((p) => (
        <Text key={p.handle} style={ui.detail}>
          @{p.handle} ·{' '}
          {p.metres == null
            ? 'Stats pending'
            : display.distance(p.metres) + ' · ' + p.roads + ' new sections'}
        </Text>
      ))}
      {error && <Text style={ui.detail}>{error}</Text>}
      {summary &&
        me &&
        recording && (!previous || previous.roads !== session.roads || previous.metres !== Math.round(session.metres)) && (
          <Button
            disabled={busy}
            label={previous ? 'Update shared stats' : 'Share my group stats'}
            onPress={() =>
              Alert.alert(
                'Share with this group?',
                display.distance(session.metres) + ' and ' +
                  session.roads +
                  ' rider unlocks. ' +
                  (pending ? 'Some roads are still matching. ' : '') +
                  'Your personal route stays private.' +
                  (ambiguous ? ' You shared stats before this update. Replace them if this is the same recording, or add this as a separate ride.' : ''),
                [
                  { text: 'Cancel' },
                  ...(ambiguous ? [{text:'Replace previous',onPress:()=>contribute(true)}] : []),
                  {text:ambiguous?'Add separate ride':'Share',onPress:()=>contribute(false)},
                ],
              )
            }
          />
        )}
      {data.photos.map((id) => (
        <Photo key={id} id={id} api={api} />
      ))}
      {me && (
        <Button
          disabled={busy}
          label="Add photo to recap & chat"
          onPress={() =>
            run(async () => {
              const photo = await pickImage();
              if (photo)
                await api('send', {
                  revision: data.revision,
                  key: String(Date.now()),
                  body: 'Ride photo',
                  photo,
                });
            })
          }
        />
      )}
      <Button label="Refresh recap" disabled={busy} onPress={load} />
    </View>
  );
}
