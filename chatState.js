// Server IDs are sparse across conversations. Only cross incoming items that
// actually occupied the viewport. A later item alone cannot mark a gap read.
export function readThrough(rows, read, seen) {
  let through = Number(read) || 0;
  for (const row of rows) {
    if (row.own || row.id <= through) continue;
    if (!seen.has(row.id)) break;
    through = row.id;
  }
  return through;
}
export function mergeRows(...pages) {
  const unique = new Map();
  for (const page of pages) for (const row of page) unique.set(row.id, row);
  return [...unique.values()].sort((a, b) => a.id - b.id);
}
// Load through the previous read boundary before positioning or acknowledging.
// For refreshes, bridge even a burst larger than one page before merging.
export async function loadThread(
  fetch,
  previous,
  alive,
  pendingSince = Infinity,
) {
  const packet = await fetch({});
  let rows = packet.rows,
    page = rows;
  const anchor = previous?.at(-1)?.id ?? packet.read ?? 0;
  while (
    alive() &&
    page.length === 50 &&
    (page[0].id > anchor ||
      (!previous.length && Date.parse(page[0].sent_at) >= pendingSince))
  ) {
    const cursor = page[0].id;
    page = (await fetch({ before: cursor })).rows;
    if (page.some((m) => m.id >= cursor))
      throw Error('Chat history needs a refresh.');
    rows = page.concat(rows);
  }
  const before = rows.length ? previous.filter((m) => m.id < rows[0].id) : [];
  return {
    ...packet,
    rows: mergeRows(before, rows),
    older: page.length === 50 || before.length > 0,
  };
}

export const chatPrefix = (owner) => 'chat-private:v1:' + owner + ':';
export function threadKey(owner, direct, id) {
  if (!owner || !id) throw Error('Chat requires an account and conversation');
  return chatPrefix(owner) + (direct ? 'dm:' : 'group:') + id + ':';
}
const retention = 24 * 60 * 60 * 1000;
let queue = Promise.resolve();
function serial(op) {
  const task = queue.then(op);
  queue = task.catch(() => {});
  return task;
}
// App-private storage. Separate keys keep large photo sends out of the draft
// write path. No background auto-send after a session changes.
export function cacheItem(store, prefix, id, data, clearDraft = false) {
  return serial(async () => {
    if (!data) return store.removeItem(prefix + id);
    await store.setItem(
      prefix + id,
      JSON.stringify({ expires: Date.now() + retention, data }),
    );
    if (clearDraft) await store.removeItem(prefix + 'draft');
  });
}
export function readCache(store, prefix) {
  return serial(async () => {
    const keys = (await store.getAllKeys()).filter((k) => k.startsWith(prefix));
    const pending = [];
    let draft = {};
    for (const key of keys) {
      let saved;
      try {
        saved = JSON.parse(await store.getItem(key));
      } catch {
        continue;
      }
      if (!saved?.data || !(saved.expires > Date.now())) {
        await store.removeItem(key);
        continue;
      }
      if (key === prefix + 'draft') draft = saved.data;
      else pending.push({ ...saved.data, failed: true });
    }
    return {
      draft,
      pending: pending.sort((a, b) => a.sent_at.localeCompare(b.sent_at)),
    };
  });
}
// Queue the removal after outstanding draft writes. Keep DMs and other
// group threads (including those for a different account) intact.
export function clearThread(store, owner, room) {
  const prefix = threadKey(owner, false, room);
  return serial(async () => {
    const keys = (await store.getAllKeys()).filter(key => key.startsWith(prefix));
    for (const key of keys) await store.removeItem(key);
  });
}

export function sweepChat(store, owner, removeAll = false) {
  return serial(async () => {
    for (const key of (await store.getAllKeys()).filter((k) =>
      k.startsWith(chatPrefix(owner)),
    )) {
      let expires = 0;
      const raw = removeAll ? null : await store.getItem(key);
      try {
        expires = JSON.parse(raw)?.expires;
      } catch {}
      if (!(expires > Date.now())) await store.removeItem(key);
    }
  });
}
