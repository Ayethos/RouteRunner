import { reminderTimes } from './experienceData';
import React, { useEffect, useState, useRef } from 'react';
import {
  AppState,
  Text,
  View,
  TextInput,
  Pressable,
  ScrollView,
  Alert,
  Image,
  RefreshControl,
} from 'react-native';
import * as Notifications from 'expo-notifications';
import { pickImage } from './GroupTools';
import { ui, ink, StateCard } from './Design';

function Button({ title, press, disabled }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => ({
        opacity: disabled || pressed ? 0.5 : 1,
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 6,
      })}
    >
      <Text style={{ color: ink.navigation, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}
const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 };
const input = [
  ui.detail,
  { backgroundColor: ink.canvas, padding: 12, borderRadius: 12, color: ink.text, minHeight: 48 },
];
export function Composer({ request, initial = '', onSent }) {
  const [body, set] = useState(initial),
    [photo, image] = useState(null),
    [busy, wait] = useState(false),
    [open, toggle] = useState(false);
  if (!open)
    return (
      <Button
        title={initial ? 'Post highlights to friends' : 'Share an update or photo'}
        press={() => toggle(true)}
      />
    );
  return (
    <View style={ui.card}>
      <Text style={ui.title}>Friends only</Text>
      <TextInput
        accessibilityLabel="Update"
        value={body}
        multiline
        maxLength={400}
        onChangeText={set}
        style={input}
        placeholder="What did you discover?"
        placeholderTextColor={ink.muted}
      />
      {photo && (
        <Image
          source={{ uri: 'data:image/jpeg;base64,' + photo }}
          style={{ height: 155 }}
          resizeMode="contain"
        />
      )}
      <Text style={ui.detail}>
        No map is attached. Check your text and photo for private details before posting.
      </Text>
      <View style={row}>
        <Button
          title={photo ? 'Remove photo' : 'Add photo'}
          disabled={busy}
          press={async () => {
            try {
              image(photo ? null : await pickImage());
            } catch {
              Alert.alert('Could not load photo');
            }
          }}
        />
        <Button
          title={busy ? 'Posting…' : 'Post'}
          disabled={busy || !body.trim()}
          press={async () => {
            wait(true);
            try {
              await request('activity:post', { body: body.trim(), photo });
              image(null);
              set(initial);
              toggle(false);
              if (onSent) onSent();
              else Alert.alert('Shared with friends');
            } catch (e) {
              Alert.alert('Unable to post', e.message);
            } finally {
              wait(false);
            }
          }}
        />
        <Button title="Cancel" disabled={busy} press={() => toggle(false)} />
      </View>
    </View>
  );
}
function Post({ p, request, refresh }) {
  const [text, set] = useState(''),
    [busy, wait] = useState(false);
  async function act(op, args = {}) {
    if (busy) return;
    wait(true);
    try {
      await request('activity:' + op, { post: p.id, ...args });
      if (op === 'report') Alert.alert('Report sent');
      else {
        if (op === 'reply') set('');
        refresh();
      }
    } catch (e) {
      Alert.alert('Couldn’t update activity', e.message);
    } finally {
      wait(false);
    }
  }
  const confirm = (label, op, args) =>
    Alert.alert(label + '?', undefined, [{ text: 'Cancel' }, { text: label, onPress: () => act(op, args) }]);
  return (
    <View style={ui.card}>
      <Text style={ui.title}>@{p.handle}</Text>
      <Text style={ui.detail}>
        {new Date(p.sent).toLocaleString()} · {p.hidden ? 'Only me' : 'Friends'}
      </Text>
      <Text style={[ui.detail, { color: ink.text }]}>{p.body}</Text>
      {p.photo && (
        <Image
          source={{ uri: 'data:image/jpeg;base64,' + p.photo }}
          resizeMode="contain"
          style={{ height: 220 }}
        />
      )}
      <View style={row}>
        <Button title={(p.liked ? '♥ ' : '♡ ') + p.likes} press={() => act('like')} />
        {p.mine ? (
          <>
            <Button
              title={p.hidden ? 'Show to friends' : 'Make private'}
              press={() => act('visibility', { hidden: !p.hidden })}
            />
            <Button title="Delete" press={() => confirm('Delete post', 'delete')} />
          </>
        ) : (
          <Button title="Report" press={() => confirm('Report post', 'report')} />
        )}
      </View>
      {p.comments.map((c) => (
        <View key={c.id} style={row}>
          <Text style={[ui.detail, { flex: 1 }]}>
            @{c.handle} · {c.body}
          </Text>
          {(p.mine || c.mine) && (
            <Button title="Remove" press={() => confirm('Remove comment', 'remove', { comment: c.id })} />
          )}
          {!c.mine && (
            <Button title="Report" press={() => confirm('Report comment', 'report', { comment: c.id })} />
          )}
        </View>
      ))}
      <View style={row}>
        <TextInput
          style={[input, { flex: 1 }]}
          value={text}
          maxLength={300}
          onChangeText={set}
          placeholder="Comment"
          placeholderTextColor={ink.muted}
        />
        <Button
          title="Send"
          disabled={!text.trim() || busy}
          press={() => act('reply', { body: text.trim() })}
        />
      </View>
    </View>
  );
}
export function Activity({ request, open }) {
  const [posts, set] = useState(null),
    [plans, upcoming] = useState([]),
    [error, fail] = useState(false),
    [busy, wait] = useState(false),
    [more, next] = useState(false);
  const version = useRef(0);
  async function refresh(before) {
    const v = ++version.current;
    wait(true);
    fail(false);
    try {
      const [rows, rides] = await Promise.all([
        request('activity:list', { before }),
        request('activity:plans'),
      ]);
      if (v !== version.current) return;
      set((old) => (before ? [...old, ...rows] : rows));
      next(rows.length === 10);
      upcoming(rides.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)));
    } catch {
      if (v === version.current) {
        set(null);
        fail(true);
      }
    } finally {
      if (v === version.current) wait(false);
    }
  }
  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (v) => {
      if (v === 'active') refresh();
    });
    return () => {
      version.current++;
      sub.remove();
    };
  }, [request]);
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 12, paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={() => refresh()} />}
    >
      <Composer request={request} onSent={() => refresh()} />
      {plans.map((p) => (
        <Pressable
          key={p.room}
          style={ui.card}
          onPress={() => open({ id: p.room, name: p.name, openRide: true })}
        >
          <Text style={ui.title}>{p.name} ›</Text>
          <Text style={ui.detail}>Upcoming group ride · {new Date(p.time).toLocaleString()}</Text>
        </Pressable>
      ))}
      {error ? (
        <StateCard title="Activity unavailable" retry={() => refresh()} />
      ) : !posts ? (
        <StateCard title="Loading activity" loading />
      ) : !posts.length ? (
        <StateCard title="No updates yet" detail="Posts from your friends will appear here." />
      ) : (
        posts.map((p) => <Post key={p.id} p={p} request={request} refresh={() => refresh()} />)
      )}
      {more && posts?.length > 0 && (
        <Button title="Older updates" disabled={busy} press={() => refresh(posts.at(-1).sent)} />
      )}
    </ScrollView>
  );
}
let queue = Promise.resolve();
let currentSync;
export function refreshReminders() {
  currentSync?.();
}
export function useReminders(account, request, page) {
  useEffect(() => {
    let alive = true;
    function sync() {
      queue = queue
        .catch(() => {})
        .then(async () => {
          if (!alive || AppState.currentState !== 'active') return;
          const scheduled = await Notifications.getAllScheduledNotificationsAsync();
          const old = new Map(
            scheduled.filter((n) => n.identifier.startsWith('joyride:')).map((n) => [n.identifier, n]),
          );
          for (const [key, n] of old)
            if (!account || n.content.data?.owner !== account) {
              await Notifications.cancelScheduledNotificationAsync(key);
              old.delete(key);
            }
          if (!account || !alive || !(await Notifications.getPermissionsAsync()).granted) return;
          const plans = await request('activity:plans');
          if (!alive) return;
          const desired = reminderTimes(plans, Date.now());
          for (const key of old.keys())
            if (!desired.has(key)) await Notifications.cancelScheduledNotificationAsync(key);
          for (const [identifier, { time, min, room }] of desired)
            if (alive && !old.has(identifier))
              await Notifications.scheduleNotificationAsync({
                identifier,
                content: {
                  title: 'Upcoming group ride',
                  body: 'Departure in ' + min + ' minutes',
                  data: { kind: 'rideReminder', roomId: room, owner: account },
                },
                trigger: {
                  type: Notifications.SchedulableTriggerInputTypes.DATE,
                  date: new Date(time),
                  channelId: 'group-messages',
                },
              });
        })
        .catch(() => {});
    }
    currentSync = sync;
    sync();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') sync();
    });
    const t = account ? setInterval(sync, page === 'friends' ? 30000 : 180000) : null;
    return () => {
      if (currentSync === sync) currentSync = null;
      alive = false;
      sub.remove();
      clearInterval(t);
    };
  }, [account, request, page]);
}
