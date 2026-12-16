export function newTelemetry() {
  return { moving: 0, stopped: 0, last: null, series: [] };
}
export function sample(t, loc) {
  const { speed, altitude, altitudeAccuracy } = loc.coords;
  const s = Number.isFinite(speed) && speed >= 0 ? speed : null;
  const h =
    Number.isFinite(altitude) &&
    (!Number.isFinite(altitudeAccuracy) || (altitudeAccuracy >= 0 && altitudeAccuracy <= 40))
      ? Math.round(altitude)
      : null;
  const time = loc.timestamp;
  if (!Number.isFinite(time) || time <= t.last?.time) return;
  if (t.last && time - t.last.time <= 15000 && s != null && t.last.s != null) {
    const seconds = (time - t.last.time) / 1000;
    if ((s + t.last.s) / 2 >= 1) t.moving += seconds;
    else t.stopped += seconds;
  }
  t.last = { time, s };
  if (t.series.length && time - t.series.at(-1)[0] < 2000) return;
  t.series.push([time, s === null ? null : Math.round(s * 10) / 10, h]);
  if (t.series.length > 3600) t.series = t.series.filter((_, i) => i % 2 === 0);
}
export function exportZones(zones, line) {
  if (!zones) return null;
  if (!line?.length) return zones;
  return [...zones, { point: line[0], radius: 250 }, { point: line.at(-1), radius: 250 }];
}
export function groupsAtFinish(sessions, metres, now) {
  const rows = new Map();
  for (const s of sessions) {
    const row = rows.get(s.revision) ?? {
      room: s.room,
      name: s.name,
      revision: s.revision,
      metres: 0,
      roads: 0,
      intervals: [],
    };
    row.metres += Math.max(0, (s.end ?? metres) - s.start);
    row.roads += s.roads;
    row.intervals.push([s.from, s.until ?? now]);
    rows.set(s.revision, row);
  }
  return [...rows.values()];
}
export function withinLeg(samples, start, end) {
  return samples[0].seconds * 1000 >= start && samples.at(-1).seconds * 1000 <= end;
}
export function partialLines(lines, progress) {
  let left = Math.max(0, Math.round(lines.reduce((n, l) => n + l.length, 0) * progress));
  const out = [];
  for (const line of lines) {
    if (left <= 0) break;
    const take = line.slice(0, left);
    if (take.length > 1) out.push(take);
    left -= line.length;
  }
  return out;
}
export function statsFor(ride, formatDistance, formatSpeed) {
  const clock = (s) => Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
  return [
    ['Distance', Number.isFinite(ride.meters) ? formatDistance(ride.meters) : null],
    [
      'Duration',
      Number.isFinite(ride.seconds)
        ? ride.seconds < 60
          ? Math.floor(ride.seconds) + 's'
          : clock(ride.seconds)
        : null,
    ],
    [
      'New roads',
      Number.isFinite(ride.unlockCount) ? String(ride.unlockCount) + (ride.unlocksIncomplete ? '*' : '') : null,
    ],
    [
      'Avg speed',
      ride.seconds > 0 && Number.isFinite(ride.meters) ? formatSpeed(ride.meters / ride.seconds) : null,
    ],
    ['Top speed', Number.isFinite(ride.top) ? formatSpeed(ride.top) : null],
  ].filter(([, v]) => v != null);
}
