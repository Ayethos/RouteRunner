// Joining can be the first action after sign-in. The map's last known camera
// position and a public pin are never substitutes for a local navigation fix.
export function freshGroupFix(fix, now = Date.now()) {
  const point = fix?.point;
  return Array.isArray(point) && point.length === 2 &&
    Number.isFinite(point[0]) && Math.abs(point[0]) <= 180 &&
    Number.isFinite(point[1]) && Math.abs(point[1]) <= 90 &&
    Number.isFinite(fix.accuracy) && fix.accuracy > 0 && fix.accuracy <= 35 &&
    Number.isFinite(fix.timestamp) && fix.timestamp <= now && now - fix.timestamp <= 10000;
}

// Temporarily switch the existing watcher to navigation accuracy. It needs
// distanceInterval 0 while the rider is parked. Never publish a location here.
export async function waitForGroupGps({ services, permission, read, boost, cancelled,
  now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (cancelled()) return 'cancelled';
  try {
    if (!await services()) return 'disabled';
    if (cancelled()) return 'cancelled';
    if (!await permission()) return 'denied';
  } catch {
    return 'unavailable';
  }
  if (cancelled()) return 'cancelled';
  if (freshGroupFix(read(), now())) return 'ready';
  boost();
  const deadline = now() + 15000;
  while (!cancelled()) {
    const time = now();
    if (freshGroupFix(read(), time)) return 'ready';
    if (time >= deadline) return 'timeout';
    await sleep(Math.min(200, deadline - time));
  }
  return 'cancelled';
}

export const gpsHelp = {
  disabled: 'Turn on Location Services in your phone settings, then try again.',
  denied: 'Allow JOYRYDE to use your location while using the app, then try again.',
  unavailable: 'Check Location Services and try again while safely parked.',
  timeout: 'Check that Precise Location is on for JOYRYDE. While safely parked, try again with a clear view of the sky.',
};
