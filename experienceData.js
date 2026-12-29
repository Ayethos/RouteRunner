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
