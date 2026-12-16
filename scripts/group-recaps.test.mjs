import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function load(name) {
  const source = await readFile(new URL('../' + name + '.js', import.meta.url));
  return import('data:text/javascript;base64,' + source.toString('base64'));
}
const { groupsAtFinish, withinLeg, partialLines, exportZones, sample, newTelemetry, statsFor } =
  await load('rideInsights');
const { publicLines } = await load('privacyGeometry');

test('mask both endpoints even without custom zones, never bridge a hidden section', () => {
  const points = Array.from({ length: 31 }, (_, i) => [i / 1000, 0]);
  assert.deepEqual(publicLines(exportZones(null, points), [points]), []);
  const zones = exportZones([{ point: points[15], radius: 250 }], points);
  const safe = publicLines(zones, [points]);
  assert.deepEqual(safe, [points.slice(3, 13), points.slice(18, 28)]);
  assert.deepEqual(partialLines(safe, 0.6), [safe[0], safe[1].slice(0, 2)]);
  assert.deepEqual(publicLines(exportZones([], points), [points.slice(0, 3)]), []);
});

test('group contributions exclude approach, solo intervals and mixed batches', () => {
  const [row] = groupsAtFinish(
    [
      { room: 'a', revision: 'r', from: 3000, until: 6000, start: 1500, end: 2300, roads: 4 },
      { room: 'a', revision: 'r', from: 9000, start: 3000, roads: 7 },
    ],
    3500,
    12000,
  );
  assert.equal(row.metres, 1300);
  assert.equal(row.roads, 11);
  const eligible = (a, b) =>
    row.intervals.some(([from, to]) => withinLeg([{ seconds: a }, { seconds: b }], from, to));
  assert.equal(eligible(1, 4), false);
  assert.equal(eligible(3, 6), true);
  assert.equal(eligible(5, 10), false);
  assert.equal(eligible(10, 12), true);
});

test('movement excludes missing speeds, stale fixes and pauses', () => {
  const t = newTelemetry();
  for (const [time, speed] of [
    [0, 0],
    [2000, 0],
    [2000, 10],
    [4000, 6],
    [50000, 0],
    [52000, -1],
    [54000, 9],
  ])
    sample(t, { timestamp: time, coords: { speed, altitude: 35, altitudeAccuracy: 80 } });
  assert.equal(t.moving, 2);
  assert.equal(t.stopped, 2);
  assert.equal(t.series.length, 6);
  assert.equal(t.series[4][1], null);
  assert.ok(t.series.every(([, , h]) => h === null));
});

test('do not make up statistics for earlier rides', () => {
  assert.deepEqual(statsFor({}, String, String), []);
  assert.deepEqual(statsFor({ seconds: 42, unlockCount: 1, unlocksIncomplete: true }, String, String), [
    ['Duration', '42s'],
    ['New roads', '1*'],
  ]);
});
