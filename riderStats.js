const value = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
const empty = () => ({ count: 0, metres: 0, seconds: 0, unlocks: 0 });
const monthIndex = (d) => d.getFullYear() * 12 + d.getMonth();
export function monthDate(index) {
  return new Date(Math.floor(index / 12), index % 12, 1);
}

export function summary(rides, owner, legacy, now = new Date()) {
  const total = empty(),
    months = new Map(),
    records = {},
    history = [];
  let older = 0;
  const current = monthIndex(now);
  const seen = new Set();
  for (const ride of rides) {
    if (!ride || (ride.owner != null && ride.owner !== owner)) continue;
    const date = new Date(ride.startedAt ?? ride.date);
    if (!Number.isFinite(date.getTime()) || seen.has(date.getTime())) continue;
    if (ride.owner == null) {
      older++;
      if (!legacy) continue;
    }
    seen.add(date.getTime());
    history.push(ride);
    const index = monthIndex(date);
    if (!months.has(index)) months.set(index, empty());
    const metrics = {
      metres: value(ride.meters),
      seconds: value(ride.seconds),
      unlocks: value(ride.unlockCount),
    };
    for (const bucket of [total, months.get(index)]) {
      bucket.count++;
      for (const key of Object.keys(metrics)) bucket[key] += metrics[key];
    }
    for (const [key, number] of Object.entries(metrics)) {
      if (number > (records[key]?.number ?? 0)) records[key] = { number, date };
    }
  }
  const periods = [...new Set([current, ...months.keys()])].sort((a, b) => b - a);
  return { total, months, periods, records, history, older };
}

export function awards({ total, records, months }, roads) {
  return [
    ['First ignition', 'Complete a ride', total.count, 1],
    ['Road scout', 'Unlock 100 sections', roads, 100],
    ['Regular', 'Finish 10 rides', total.count, 10],
    ['Long way home', 'Ride 100 km in one trip', Math.floor((records.metres?.number ?? 0) / 1000), 100],
    ['Explorer', 'Unlock 1,000 sections', roads, 1000],
    ['Saddle time', 'Ride for 24 hours', Math.floor(total.seconds / 3600), 24],
    ['Road trip', 'Travel 1,000 km', Math.floor(total.metres / 1000), 1000],
    ['All seasons', 'Ride in 12 different months', months.size, 12],
  ];
}

// Count each ride once per cell. GPS sample frequency and traffic stops should
// not make a street look more popular. Coarsen large histories to bound map work.
export function heatData(history, zones, hidden) {
  if (!zones) return null;
  let scale = 1000;
  let cells = new Map();
  const add = (map, x, y, count, last) => {
    const key = x + '/' + y;
    const old = map.get(key);
    if (!old) map.set(key, { x, y, count, last });
    else if (old.last !== last) {
      old.count += count;
      old.last = last;
    }
  };
  for (const ride of history) {
    if (!Array.isArray(ride.line)) continue;
    for (const p of ride.line) {
      if (hidden(zones, p)) continue;
      add(cells, Math.floor(p[0] * scale), Math.floor(p[1] * scale), 1, ride);
    }
    while (cells.size > 6000) {
      const next = new Map();
      for (const c of cells.values()) {
        const x = Math.floor(c.x / 2),
          y = Math.floor(c.y / 2);
        const key = x + '/' + y;
        if ((next.get(key)?.count ?? 0) < c.count) next.set(key, { x, y, count: c.count });
      }
      cells = next;
      scale /= 2;
    }
  }
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  const features = [];
  for (const { x, y, count } of cells.values()) {
    const lon = (x + 0.5) / scale,
      lat = (y + 0.5) / scale;
    if (hidden(zones, [lon, lat])) continue;
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    features.push({
      type: 'Feature',
      properties: { weight: Math.min(1, 0.25 + 0.15 * (count - 1)) },
      geometry: { type: 'Point', coordinates: [lon, lat] },
    });
  }
  if (!features.length) return null;
  return {
    shape: { type: 'FeatureCollection', features },
    bounds: { ne: [east + 0.001, north + 0.001], sw: [west - 0.001, south - 0.001] },
  };
}
