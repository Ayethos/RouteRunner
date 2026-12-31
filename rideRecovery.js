// A repeated interruption before the next GPS sample must not count a pause twice.
export function pausedDuration(session, lastFix, now) {
  const end = Math.max(session.startedAt, session.resumedAt || 0, lastFix || 0);
  const gap = Math.max(0, now - end);
  return Math.max(
    0,
    Math.min(now - session.startedAt, (session.pausedMs || 0) + gap),
  );
}

export function readBatches(entries, consumed) {
  const locations = [],
    keys = [];
  let partial = false;
  for (const [key, raw] of entries) {
    if (!raw || consumed.has(key)) continue;
    keys.push(key);
    let rows;
    try {
      rows = JSON.parse(raw);
    } catch {
      partial = true;
      continue;
    }
    if (!Array.isArray(rows)) {
      partial = true;
      continue;
    }
    for (const row of rows) {
      const c = row?.coords;
      if (
        !Number.isFinite(row?.timestamp) ||
        !Number.isFinite(c?.longitude) ||
        !Number.isFinite(c?.latitude) ||
        Math.abs(c.longitude) > 180 ||
        Math.abs(c.latitude) > 90
      ) {
        partial = true;
        continue;
      }
      locations.push(row);
    }
  }
  locations.sort((a, b) => a.timestamp - b.timestamp);
  return { keys, locations, partial };
}

// Only the recorder pointer is global. Move references, never GPS batches.
// Copy first so storage errors or termination can't destroy the only copy.
const slots = ['active-ride:v1', 'pending-ride-save:v1'];
let changes = Promise.resolve();
export function reconcileRecorder(store, owner, pause) {
  const operation = changes.then(async () => {
    const state = await Promise.all(
      slots.map(async (key) => {
        const raw = await store.getItem(key);
        const record = JSON.parse(raw);
        if (raw && (!record?.owner || !Number.isFinite(record.startedAt)))
          throw Error('Unrecognised recording');
        return { key, raw, record };
      }),
    );
    if (state[0].record && state[0].record.owner !== owner) await pause();
    for (const { key, raw, record } of state) {
      if (!raw || record.owner === owner) continue;
      const local = key + ':parked:' + record.owner;
      const old = await store.getItem(local);
      if (old && old !== raw) throw Error('Another recording awaits recovery');
      await store.setItem(local, raw);
      if ((await store.getItem(key)) !== raw) throw Error('Recording changed');
      await store.removeItem(key);
    }
    for (const key of slots) {
      const local = key + ':parked:' + owner,
        raw = await store.getItem(local);
      if (!raw) continue;
      const current = await store.getItem(key);
      if (JSON.parse(raw)?.owner !== owner || (current && current !== raw))
        throw Error('Recording conflict');
      await store.setItem(key, raw);
      await store.removeItem(local);
    }
  });
  changes = operation.catch(() => {});
  return operation;
}

// Let the background feed lead when it is healthy. Fill internal gaps and
// flush the entire tail on stop. The first accepted timestamp owns the fix.
export function combineFixes(
  background,
  safety,
  startedAt,
  last,
  now,
  finishing,
) {
  const live = background.filter(
    (f) =>
      f.timestamp >= startedAt &&
      f.timestamp > last &&
      f.coords?.accuracy > 0 &&
      f.coords.accuracy <= 30,
  );
  const byTime = new Map(live.map((f) => [f.timestamp, f]));
  const cutoff = finishing
    ? Infinity
    : Math.max(now - 6000, live.at(-1)?.timestamp ?? 0);
  const pending = [],
    journal = [];
  for (const fix of safety) {
    if (
      fix.rideId !== startedAt ||
      fix.timestamp <= last ||
      byTime.has(fix.timestamp)
    )
      continue;
    if (fix.timestamp > cutoff) {
      pending.push(fix);
      continue;
    }
    journal.push(fix);
    byTime.set(fix.timestamp, fix);
  }
  return {
    pending,
    journal,
    locations: [...byTime.values()].sort((a, b) => a.timestamp - b.timestamp),
  };
}

// An archive commit and recorder cleanup are separate operations. Serialise
// with account switches and recheck both slots before removing any GPS rows.
export function clearSavedRecording(store, { owner, startedAt }) {
  const operation = changes.then(async () => {
    if (!owner || !Number.isFinite(startedAt)) throw Error('Invalid saved ride');
    const pointers = [];
    for (const key of slots) {
      const raw = await store.getItem(key);
      if (!raw) continue;
      const row = JSON.parse(raw);
      if (row?.owner !== owner || row.startedAt !== startedAt)
        throw Error('Recording changed');
      pointers.push([key, raw]);
    }
    if (!pointers.length) return;
    const prefix = slots[0] + ':' + startedAt;
    const journal = (await store.getAllKeys()).filter(key =>
      key === prefix || key.startsWith(prefix + ':batch:') || key.startsWith(prefix + ':unlock:'));
    // Preserve the pointers until cleanup succeeds, so startup can retry.
    if (journal.length) await store.multiRemove(journal);
    for (const [key, raw] of pointers) {
      if (await store.getItem(key) !== raw) throw Error('Recording changed');
      await store.removeItem(key);
    }
  });
  changes = operation.catch(() => {});
  return operation;
}

// A crash or failed cleanup can leave a draft alongside a completed ride.
// Check its saved details too, including rides moved to Deleted rides.
export async function archivedRecording(owner, raw, draft, readIndex, archive) {
  const rows = [raw, draft].filter(Boolean).map(value => JSON.parse(value));
  const id = rows[0]?.startedAt;
  if (!Number.isFinite(id) || rows.some(r => r?.owner !== owner || r.startedAt !== id)) return null;
  const summary = (await readIndex()).find(r => r.owner === owner && r.startedAt === id);
  if (!summary) return null;
  await archive.read([summary]);
  return { owner, startedAt: id };
}
