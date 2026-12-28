// Release manifest for the Australian extract. These envelopes define where
// to try the index, not a promise that every cell contains indexed roads.
export const coverageManifest = {
  version: 1,
  dataset: 'au-2026-11',
  tileVersion: 1,
  cellsPerDegree: 20,
  areas: [
    [112, -44, 154, -10],
    [158.9, -32, 159.3, -31.3],
    [167.8, -29.2, 168.1, -28.9],
    [105.4, -10.7, 105.8, -10.3],
    [96.7, -12.4, 97, -11.7],
  ],
};
export function coveredPoint([lon, lat]) {
  return coverageManifest.areas.some(
    ([w, s, e, n]) => lon >= w && lon <= e && lat >= s && lat <= n,
  );
}
export function supportedCell(key) {
  const [y, x] = key.split('/').map(Number);
  const scale = coverageManifest.cellsPerDegree;
  const lon = x / scale - 180,
    lat = y / scale - 90;
  return coverageManifest.areas.some(
    ([w, s, e, n]) =>
      lon + 1 / scale >= w && lon <= e && lat + 1 / scale >= s && lat <= n,
  );
}
export function coverageStatus(keys, state) {
  const issues = new Set();
  for (const key of keys) {
    if (!supportedCell(key)) {
      issues.add('unsupported');
      continue;
    }
    const status = state.checked.get(key);
    if (status?.generation === state.generation) continue;
    issues.add(status?.issue || 'processing');
  }
  return ['unsupported', 'missing', 'offline', 'processing']
    .filter((k) => issues.has(k))
    .join(',');
}
export function coverageMessage(status) {
  const labels = {
    unsupported:
      'Road XP is currently available in indexed areas of Australia.',
    missing: 'Some road data is missing. We’ll check again.',
    offline: 'Road data unavailable. Verification will retry.',
    processing: 'Verifying road sections…',
    paused: 'Road verification paused.',
  };
  return status
    .split(',')
    .map((k) => labels[k])
    .filter(Boolean)
    .join(' ');
}
