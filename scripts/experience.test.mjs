import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
const source = await readFile(new URL('../experienceData.js', import.meta.url));
const { areaEnvelope, areaFeature, contains, middle, nextTargets, challenges, pauseSample, reminderTimes } =
  await import('data:text/javascript;base64,' + source.toString('base64'));
const dist = ([x, y], [a, b]) => Math.hypot(x - a, y - b);
test('coarse boundary search never passes the precise coordinates', () => {
  assert.equal(areaEnvelope([153.01234, -27.41947]), areaEnvelope([153.01235, -27.41946]));
  assert.equal(areaEnvelope([153.01234, -27.41947]), '152.975,-27.475,153.075,-27.375');
});
test('suburb scan handles holes, islands and out-of-bounds roads', () => {
  const ring = (a, b) => [
    [a, a],
    [b, a],
    [b, b],
    [a, b],
    [a, a],
  ];
  const area = areaFeature({
    geometry: { type: 'MultiPolygon', coordinates: [[ring(0, 10), ring(1, 3)], [ring(20, 21)]] },
    properties: { SAL_CODE_2021: '10', SAL_NAME_2021: 'Hamilton' },
  });
  assert(contains(area, [4, 4]));
  assert(contains(area, [20.2, 20.5]));
  assert(!contains(area, [2, 2]));
  assert(!contains(area, [12, 12]));
});
test('choose actual distance midpoint and target different streets, closest first', () => {
  assert.deepEqual(
    middle(
      [
        [0, 0],
        [0, 1],
        [0, 10],
      ],
      dist,
    ),
    [0, 5],
  );
  const points = [
    [60, 0],
    [2, 0],
    [1, 0],
    [200, 0],
    [130, 0],
  ];
  assert.deepEqual(
    nextTargets(
      points.map((point) => ({ point })),
      [0, 0],
      dist,
      3,
    ),
    [
      [1, 0],
      [60, 0],
      [130, 0],
    ],
  );
});
test('auto-pause only counts confirmed rest after 90s, resumes, ignores GPS gaps', () => {
  const state = { ms: 0 };
  const add = (t, s = 0, x = 0) =>
    pauseSample(
      state,
      { timestamp: t * 1000, coords: { latitude: 0, longitude: x, speed: s, accuracy: 5 } },
      dist,
    );
  add(1);
  add(51);
  add(90);
  assert.equal(state.ms, 0);
  add(100);
  assert.equal(state.ms, 9000);
  add(101, 3);
  assert(!state.paused);
  add(111);
  add(221);
  assert.equal(state.ms, 9000);
  add(222, 0, 50);
  add(260, 0, 50);
  assert.equal(state.ms, 9000);
});
test('joined rides schedule only future alerts, respect mutes, and rekey edits', () => {
  const now = Date.parse('2026-12-17T08:00:00Z');
  const ride = { room: 'r', joined: true, time: '2026-12-17T09:00:00Z' };
  assert.deepEqual(
    [
      ...reminderTimes(
        [ride, { ...ride, room: 'b', muted: true }, { ...ride, room: 'c', joined: false }],
        now,
      ).values(),
    ].map((x) => x.min),
    [30, 10],
  );
  assert.equal(reminderTimes([ride], now + 45 * 60000).size, 1);
  assert.equal(reminderTimes([ride], now + 60 * 60000).size, 0);
  const change = { ...ride, time: '2026-12-17T09:05:00Z' };
  for (const key of reminderTimes([change], now).keys()) assert(!reminderTimes([ride], now).has(key));
});
test('Monday challenge reset keeps lifetime, commute, group and suburb totals', () => {
  const rows = challenges(
    [
      { startedAt: new Date(2026, 11, 13), commute: true, unlockCount: 51 },
      { startedAt: new Date(2026, 11, 14), sessions: [{}], unlockCount: 7 },
    ],
    [
      { count: 4, total: 4 },
      { count: 2, total: 3 },
    ],
    101,
    new Date(2026, 11, 15),
  );
  assert.deepEqual(
    rows.map((r) => r[1]),
    [7, 1, 1, 1, 51, 101, 1, 2],
  );
});
test('traverse at least 90 percent of a straight section starting at the nearest end', async () => {
  const { traversal } = await import('data:text/javascript;base64,' + source.toString('base64'));
  const point = [50, 0],
    rows = [
      {
        point,
        line: [
          [100, 0],
          [0, 0],
        ],
      },
    ];
  const result = traversal(rows, [point], [-10, 0], dist);
  assert.deepEqual(result, [
    [2.5, 0],
    [97.5, 0],
  ]);
});
