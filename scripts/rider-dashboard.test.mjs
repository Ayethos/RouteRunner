import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function load(name) {
  const source = await readFile(new URL('../' + name + '.js', import.meta.url));
  return import('data:text/javascript;base64,' + source.toString('base64'));
}
const { summary, awards, heatData, monthDate } = await load('riderStats');
const { hidden } = await load('privacyGeometry');
const owner = 'trail:account:v1:one';
const now = new Date(2026, 0, 2);
const trip = {
  owner,
  startedAt: +new Date(2025, 11, 31, 23, 56),
  meters: 100123,
  seconds: 7680,
  unlockCount: 5,
};
const trip2 = { ...trip, startedAt: +now, meters: 3000, seconds: 650, unlockCount: 99 };

test('isolates accounts and guests, legacy rides require opt-in', () => {
  const rows = [
    trip,
    { ...trip2, owner: null },
    { ...trip2, owner: 'trail:guest:v1', startedAt: 200 },
    { ...trip2, owner: 'other', startedAt: 300 },
  ];
  assert.deepEqual(summary(rows, owner, false).history, [trip]);
  const result = summary(rows, owner, true);
  assert.equal(result.older, 1);
  assert.equal(result.total.count, 2);
});
test('saved totals, monthly boundaries, duplicates and records', () => {
  const stats = summary([trip, trip2, trip], owner, false, now);
  assert.deepEqual(stats.total, { count: 2, seconds: 8330, metres: 103123, unlocks: 104 });
  assert.equal(stats.records.unlocks.number, 99);
  assert.equal(stats.records.seconds.number, 7680);
  assert.equal(monthDate(stats.periods[1]).getFullYear(), 2025);
  assert.equal(stats.months.get(stats.periods[0]).metres, 3000);
  assert.equal(stats.months.get(stats.periods[1]).metres, 100123);
});
test('milestones use actual recorded values and rank sections', () => {
  const earned = (stats) =>
    awards(stats, 100)
      .filter(([, , n, t]) => n >= t)
      .map(([label]) => label);
  assert.deepEqual(earned(summary([trip], owner, false)), ['First ignition', 'Road scout', 'Long way home']);
  assert.equal(
    awards(summary([], owner, false), 0).some(([, , n, t]) => n >= t),
    false,
  );
});
test('no fabricated values from missing or invalid measurements', () => {
  const stats = summary([{ owner, startedAt: 400, meters: -2, seconds: null, unlockCount: NaN }], owner, false);
  assert.deepEqual(stats.records, {});
  assert.equal(stats.total.metres, 0);
});
test('heatmap counts repeat visits, ignores stationary samples and hides zones', () => {
  const point = [153, -27],
    line = [point, point, point];
  const single = heatData([{ line }], [], hidden);
  assert.equal(single.shape.features.length, 1);
  const twice = heatData([{ line }, { line }], [], hidden);
  assert.ok(twice.shape.features[0].properties.weight > single.shape.features[0].properties.weight);
  assert.equal(heatData([{ line }], null, hidden), null);
  assert.equal(heatData([{ line }], [{ point, radius: 250 }], hidden), null);
});
test('large tracks cap the number of map features', () => {
  const line = Array.from({ length: 18000 }, (_, i) => [130 + i / 1000, -27]);
  assert.ok(heatData([{ line }], [], hidden).shape.features.length <= 6000);
});
