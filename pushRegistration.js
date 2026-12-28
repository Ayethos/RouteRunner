// Registration and retirement must be ordered even when logout races a token refresh.
let chain = Promise.resolve();
function serial(operation) {
  const next = chain.then(operation);
  chain = next.catch(() => {});
  return next;
}
const prefix = 'joyryde.route-push:';
const retire = 'push-retire:v1:';
const read = (value) =>
  value?.startsWith('{') ? JSON.parse(value) : { token: value };
export function registerPush(store, owner, token, request, active) {
  return serial(async () => {
    if (!active()) return;
    const key = prefix + owner;
    const old = read(await store.getItem(key));
    const { receipt } = await request('routePush:register', { token });
    if (!receipt) throw Error('Registration incomplete');
    try {
      await store.setItem(key, JSON.stringify({ token, receipt }));
    } catch (error) {
      await request('routePush:unregister', { token });
      throw error;
    }
    if (old.receipt && old.token !== token)
      await store.setItem(retire + old.receipt, '1');
  });
}
export function releasePush(store, owner, request) {
  return serial(async () => {
    const key = prefix + owner;
    const { token, receipt } = read(await store.getItem(key));
    if (receipt) await store.setItem(retire + receipt, '1');
    else if (token)
      await request('routePush:unregister', { token }).catch(() => {});
    await store.removeItem(key);
  });
}
// A receipt can remove only that generation. Never carry an auth session across logout.
export function retryRemovals(store, url, key) {
  return serial(async () => {
    for (const item of (await store.getAllKeys()).filter((k) =>
      k.startsWith(retire),
    )) {
      const controller = new AbortController(),
        timer = setTimeout(() => controller.abort(), 4500);
      try {
        const status = await fetch(
          url + '/rest/v1/rpc/retire_push_registration',
          {
            method: 'POST',
            signal: controller.signal,
            headers: { apikey: key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ receipt: item.slice(retire.length) }),
          },
        );
        if (status.ok) await store.removeItem(item);
        else break;
      } finally {
        clearTimeout(timer);
      }
    }
  });
}
export async function currentNotice(data, owner, request) {
  if (!owner || data?.owner !== owner) return false;
  if (!['roomMessage', 'roomInvite', 'rideReminder'].includes(data.kind))
    return true;
  if (typeof data.roomId !== 'string') return false;
  const rooms = await request('room:list', {});
  return rooms.some(
    (room) =>
      room.id === data.roomId &&
      Boolean(room.accepted) === (data.kind !== 'roomInvite'),
  );
}
