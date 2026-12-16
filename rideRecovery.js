// A repeated interruption before the next GPS sample must not count a pause twice.
export function pausedDuration(session, lastFix, now) {
  const end = Math.max(session.startedAt, session.resumedAt || 0, lastFix || 0);
  const gap = Math.max(0, now - end);
  return Math.max(0, Math.min(now - session.startedAt, (session.pausedMs || 0) + gap));
}

export function readBatches(entries, consumed) {
  const locations = [], keys = [];
  let partial = false;
  for (const [key, raw] of entries) {
    if (!raw || consumed.has(key)) continue;
    keys.push(key);
    let rows;
    try { rows = JSON.parse(raw); } catch { partial = true; continue; }
    if (!Array.isArray(rows)) { partial = true; continue; }
    for (const row of rows) {
      const c = row?.coords;
      if (!Number.isFinite(row?.timestamp) || !Number.isFinite(c?.longitude) || !Number.isFinite(c?.latitude) ||
          Math.abs(c.longitude) > 180 || Math.abs(c.latitude) > 90) { partial = true; continue; }
      locations.push(row);
    }
  }
  locations.sort((a,b) => a.timestamp - b.timestamp);
  return { keys, locations, partial };
}
