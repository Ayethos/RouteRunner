import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
function section(from, to) {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert(start >= 0 && end > start);
  return app.slice(start, end);
}
const planner = plan => Function('planRoadRoute',
  section('async function planDirectionsRoute(', '// ---- App ') + 'return planDirectionsRoute;')(plan);
const a = [153, -27], b = [153.01, -27.02], c = [153.03, -27.04];

test('a legacy Explore preference makes just one normal route request and honours tolls', async () => {
  const calls = [];
  const plan = planner((...args) => calls.push(args));
  await plan(a, [b, c], true, { mode: 'explore', avoidTolls: true });
  assert.deepEqual(calls, [[[a, b, c], false, true, true]]);
});

test('changing tolls on an old loop keeps its ordered stops and return, leaving the saved route intact', async () => {
  const waypoints = [a, b, c, a];
  const saved = Object.freeze({ waypoints, lines: [waypoints], mode: 'explore', avoidTolls: false });
  const planned = { lines: [[a, b], [b, c], [c, a]], seconds: 1100 };
  let preview, displayed, toll, busy;
  const calls = [];
  const env = {
    routePreview: saved, savingRouteRef: { current: false }, avoidDirectionTolls: false,
    setRoutePreview: update => { preview = update(saved); },
    setSavingRoute: value => { busy = value; },
    rememberToll: value => { toll = value; },
    showOnMap: lines => { displayed = lines; },
    planDirectionsRoute: planner((...args) => { calls.push(args); return planned; }),
  };
  await Function(...Object.keys(env), section('  const updateRoutePreferences =', '  const startDirections =')
    + 'return updateRoutePreferences(true);')(...Object.values(env));
  assert.deepEqual(calls, [[waypoints, false, true, true]]);
  assert.equal(preview.mode, 'direct');
  assert.equal(preview.waypoints, waypoints);
  assert.equal(displayed, planned.lines);
  assert.equal(saved.mode, 'explore');
  assert.equal(toll, true);
  assert.equal(busy, false);
  assert.equal(env.savingRouteRef.current, false);
});
