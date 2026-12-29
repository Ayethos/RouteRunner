import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const source = (name) => readFile(new URL('../' + name + '.js', import.meta.url), 'utf8');
const uri = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const stats = uri(await source('riderStats'));
const { summary } = await import(stats);
const { trends, stopsForRide } = await import(uri((await source('rideTrends')).replace('./riderStats', stats)));
const archive = await source('RideArchive');
const { filtered } = await import(
  uri(archive.slice(archive.indexOf('const day='), archive.indexOf('export function ArchiveFilters')))
);
const app = await source('App');
const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
const { distM, zoneOverlay, overview, LOOP_MODES } = await import(
  uri(
    [
      'const toRad=v=>v*Math.PI/180;',
      section('function distM(', 'const LIVE_DISCOVERY_MAX_POINTS'),
      section('function routeOffsets(', 'function remainingRouteLines'),
      section('function offsetPoint(', 'async function planDirectionsRoute'),
      (await source('loopSearch')),
      'export {distM,zoneOverlay};',
      'export function overview(mock,minutes,avoid,stop,progress){return makeLoopSearch({planRoadRoute:mock,distM,trailCells:makeTrailCells(distM),offsetPoint,routeOffsets,loopBacktracking:route=>loopBacktracking(route,distM)})([153,-27],[],[],0,avoid,minutes.map(minutes=>({minutes})),progress,stop)}',
    ].join('\n'),
  )
);
test('Discovery streak crosses months, excludes other accounts, and totals by bike', () => {
  const rides = [30, 31, 32, 32].map((n, i) => ({
    owner: 'a',
    meters: 1000,
    startedAt: +new Date(2026, 0, n, i),
    unlockCount: 1,
    bikeId: 'R',
  }));
  const now = new Date(2026, 1, 1);
  const data = trends(summary([...rides, { ...rides[0], owner: 'b', meters: 50000 }], 'a', false, now), 4, now);
  assert.equal(data.streak, 3);
  assert.equal(data.counts.get('R'), 4);
  assert.deepEqual(data.periods, [2, 2]);
  assert.deepEqual(data.weeks, [4, 0]);
});
test('Ride again keeps endpoints, order and bends inside the waypoint cap', () => {
  const points = Array.from({ length: 150 }, (_, i) => [153 + i / 1000, -27 + Math.sin(i) * 0.01]);
  const path = stopsForRide(points, distM);
  assert.equal(path.length, 12);
  assert.equal(path[0], points[0]);
  assert.equal(path.at(-1), points.at(-1));
  assert.ok(path.every((p, i) => !i || points.indexOf(p) > points.indexOf(path[i - 1])));
  assert.deepEqual(stopsForRide([], distM), []);
});
test('Calendar, group, bike, search, range and favourite filters combine', () => {
  const r = {
    startedAt: +new Date(2026, 11, 16),
    sessions: [{ name: 'North' }],
    bike: '675',
    pinned: true,
    meters: 20000,
  };
  const state = {
    calendar: true,
    month: 2026 * 12 + 11,
    date: 16,
    group: 'North',
    bike: '675',
    range: '20–100 km',
    q: 'north',
    favourite: true,
  };
  assert.deepEqual(
    filtered([r, { ...r, pinned: false }, { ...r, meters: 19000 }, { ...r, startedAt: 100 }], state, () => ''),
    [r],
  );
});
test('Explore presets run shortest to longest from left to right', () => {
  assert.deepEqual(LOOP_MODES.map(({label, minutes}) => [label, minutes]), [
    ['Short', 30],
    ['Medium', 60],
    ['Long', 90],
    ['Adventure', 120],
  ]);
});
test('Explore forwards toll rules, publishes progressively and stops on dismissal', async () => {
  for (const avoid of [true, false]) {
    let calls = 0,
      stop = false;
    const { options } = await overview(
      async (points, _, __, tolls) => {
        calls++;
        assert.equal(tolls, avoid);
        return { lines: [points], steps: [{}], seconds: 2700, unsealed: 0 };
      },
      [45, 90],
      avoid,
      () => stop,
      () => {
        stop = true;
      },
    );
    assert.equal(options.length, 1);
    assert.equal(options[0].minutes, 45);
    assert.equal(calls, 4);
  }
});
test('Explore limits retries after a rate limit', async () => {
  let n = 0;
  const result = await overview(
    async () => {
      n++;
      throw Object.assign(Error(), { status: 429 });
    },
    LOOP_MODES.map(mode => mode.minutes),
    true,
    () => false,
    () => {},
  );
  assert.equal(n, 4);
  assert.equal(result.failed, true);
  assert.equal(result.options.length, 0);
});
test('Zone circles use saved metres, close at the date line and omit labels', () => {
  const zones = [100, 250, 500, 1000].map((radius, i) => ({
    kind: 'Home', point: i === 3 ? [179.999, 60] : [153.03, -27.46], radius,
  }));
  const { features } = zoneOverlay(zones, true);
  assert.equal(features.length, zones.length);
  features.forEach(({ geometry, properties }, index) => {
    assert.deepEqual(properties, {});
    const [ring] = geometry.coordinates;
    assert.deepEqual(ring[0], ring.at(-1));
    for (const point of ring) {
      assert.ok(Math.abs(distM(zones[index].point, point) - zones[index].radius) < 0.01);
      assert.ok(Math.abs(point[0] - zones[index].point[0]) < 1);
    }
  });
});
test('Hiding circles leaves the same zone protected and removes all overlay data', async () => {
  const { hidden } = await import(uri(await source('privacyGeometry')));
  const zones = [{ kind: 'Work', radius: 250, point: [153, -27] }];
  assert.deepEqual(zoneOverlay(zones, false).features, []);
  assert.deepEqual(zoneOverlay(null, true).features, []);
  assert.ok(hidden(zones, zones[0].point));
  assert.equal(zoneOverlay(zones, true).features.length, 1);
});

test('unlocks use neon pink, with a translucent high-contrast privacy boundary on dark maps', async () => {
  const {privacyStyles: {light, dark}, unlockPink} = await import(uri(await source('routeRendering')));
  assert.equal(unlockPink, '#FF0A87');
  assert.deepEqual(light.fill, {fillColor:'#000000', fillOpacity:0.24});
  assert.ok(dark.fill.fillOpacity > 0 && dark.fill.fillOpacity < .3);
  assert.ok(dark.casing.lineWidth > dark.edge.lineWidth && dark.edge.lineWidth > light.edge.lineWidth);
  assert.ok(dark.edge.lineOpacity > .9 && dark.casing.lineOpacity > .8);
  const channels = hex => hex.slice(1).match(/../g).map(c => parseInt(c, 16));
  assert.ok(channels(dark.edge.lineColor).every(c => c > 200));
  assert.ok(channels(dark.casing.lineColor).every(c => c < 40));
});
