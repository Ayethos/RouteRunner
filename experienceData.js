// Only the coarse search cell leaves the device. Test exact containment locally.
export function areaEnvelope([x, y]) {
  const lon = Math.floor(x * 20) / 20,
    lat = Math.floor(y * 20) / 20;
  return [lon - 0.025, lat - 0.025, lon + 0.075, lat + 0.075].map((v) => v.toFixed(3)).join(',');
}
export function areaFeature({ geometry, properties: p }) {
  if (!p?.SAL_CODE_2021 || !['Polygon', 'MultiPolygon'].includes(geometry?.type)) return null;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const bounds = [180, 90, -180, -90];
  for (const [ring] of polygons)
    for (const [x, y] of ring) {
      bounds[0] = Math.min(bounds[0], x);
      bounds[1] = Math.min(bounds[1], y);
      bounds[2] = Math.max(bounds[2], x);
      bounds[3] = Math.max(bounds[3], y);
    }
  return { id: String(p.SAL_CODE_2021), name: p.SAL_NAME_2021, bounds, geometry };
}
export function contains(area, [x, y]) {
  const [w, s, e, n] = area.bounds;
  if (x < w || x > e || y < s || y > n) return false;
  function hit(ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = ring[i],
        [c, d] = ring[j];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside;
    }
    return inside;
  }
  const g = area.geometry;
  return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(
    ([outer, ...holes]) => hit(outer) && !holes.some(hit),
  );
}
export function middle(line, dist, fraction = 0.5) {
  const lengths = line.slice(1).map((p, i) => dist(line[i], p));
  let left = lengths.reduce((a, b) => a + b, 0) * fraction;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i])
      return line[i].map((v, k) => v + ((line[i + 1][k] - v) * left) / (lengths[i] || 1));
    left -= lengths[i];
  }
  return line.at(-1);
}
export function nextTargets(rows, origin, dist, limit = 6) {
  let here = origin;
  const targets = [];
  for (let i = 0; i < limit; i++) {
    let best = null,
      score = Infinity;
    for (const r of rows) {
      if (targets.some((p) => dist(p, r.point) < 45)) continue;
      const d = dist(here, r.point);
      if (d < score) {
        score = d;
        best = r;
      }
    }
    if (!best) break;
    targets.push(best.point);
    here = best.point;
  }
  return targets;
}
export function challenges(rides, areas, xp, now = new Date()) {
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const sum = (rs) => rs.reduce((n, r) => n + (r.unlockCount || 0), 0);
  const date = (r) => new Date(r.startedAt ?? r.date);
  const weekly = rides.filter((r) => date(r) >= monday && date(r) <= now);
  return [
    ['This week · new sections', sum(weekly), 30],
    ['This week · rides', weekly.length, 3],
    ['Weekend Warrior · weekend rides', rides.filter((r) => [0, 6].includes(date(r).getDay())).length, 3],
    ['Local Legend · suburbs completed', areas.filter((a) => a.total && a.count === a.total).length, 1],
    ['The Long Way Home · commute unlocks', sum(rides.filter((r) => r.commute)), 50],
    ['Road Collector · sections', xp, 1000],
    [
      'Social Butterfly · group rides',
      rides.filter((r) => r.sessions?.length || r.groupRides?.length).length,
      5,
    ],
    ['Beyond Familiar · suburbs explored', areas.filter((a) => a.count > 0).length, 5],
  ];
}
export function pauseSample(state, loc, dist) {
  const {
    timestamp: t,
    coords: { speed, longitude, latitude, accuracy },
  } = loc;
  const here = [longitude, latitude];
  if (!(accuracy > 0 && accuracy <= 30) || t <= state.last) return;
  if (
    speed == null ||
    speed < 0 ||
    speed >= 1 ||
    !state.anchor ||
    t - state.last > 60000 ||
    dist(state.anchor, here) > 22
  ) {
    state.anchor = speed >= 0 && speed != null && speed < 1 ? here : null;
    state.since = t;
    state.paused = false;
  } else if (t - state.since >= 90000) {
    state.ms += t - Math.max(state.since + 90000, state.last);
    state.paused = true;
  }
  state.last = t;
}

export function reminderTimes(plans, now) {
  const desired = new Map();
  const rides = plans
    .filter((p) => p.joined && !p.muted && Date.parse(p.time) > now)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(0, 20);
  for (const p of rides)
    for (const min of [30, 10]) {
      const time = Date.parse(p.time) - min * 60000;
      if (time > now + 2000)
        desired.set('joyride:' + p.room + ':' + time + ':' + min, { time, min, room: p.room });
    }
  return desired;
}

// Request an entry and exit on each road rather than ending halfway along it.
// The routing engine still chooses legal travel direction and road access.
export function traversal(rows, points, origin, dist) {
  let previous = origin;
  const stops = [];
  for (const point of points) {
    const line = rows.find((r) => r.point === point)?.line;
    if (!line) continue;
    const a = middle(line, dist, 0.025),
      b = middle(line, dist, 0.975);
    const [entry, exit] = dist(previous, a) <= dist(previous, b) ? [a, b] : [b, a];
    if (dist(previous, entry) > 4) stops.push(entry);
    if (dist(entry, exit) < 10) stops.push(point);
    stops.push(exit);
    previous = exit;
  }
  return stops;
}
