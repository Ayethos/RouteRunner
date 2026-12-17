import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const load = async (name) =>
  import(
    'data:text/javascript;base64,' +
      (await readFile(new URL('../' + name + '.js', import.meta.url))).toString('base64')
  );
const { friendPin } = await load('friendPin');
const { hidden } = await load('privacyGeometry');
function fixture(custom) {
  let time = 100000,
    fix = null,
    active = true,
    stage = 'off';
  const calls = [];
  const zones = [
    { kind: 'Home', point: [153, -27], radius: 250 },
    { kind: 'Work', point: [153.02, -27], radius: 100 },
  ];
  const location = {
    get blocked() {
      return !fix || hidden(zones, fix.point, fix.point, fix.accuracy);
    },
    get current() {
      return this.blocked ? null : fix;
    },
  };
  const pin = friendPin({
    location,
    active: () => active,
    status: (s) => (stage = s),
    now: () => time,
    request: async (name, args) => {
      calls.push([name, args]);
      return custom ? custom(name) : name === 'start' ? 'id' : true;
    },
  });
  return {
    pin,
    calls,
    stage: () => stage,
    move: (lon, accuracy = 5) => {
      fix = { point: [lon, -27], accuracy, timestamp: time };
    },
    advance: (ms) => (time += ms),
    background: () => (active = false),
  };
}
test('Sharing requires an active ride and a clear fix, pauses at work, resumes outside', async () => {
  const f = fixture();
  f.move(153.01);
  f.pin.enable(null);
  await f.pin.tick();
  assert.equal(f.stage(), 'off');
  assert.deepEqual(f.calls, []);
  f.advance(100);
  f.pin.enable(100100);
  await f.pin.tick();
  assert.equal(f.stage(), 'gps');
  for (const x of [153, 153.0026]) {
    f.move(x);
    await f.pin.tick();
    assert.equal(f.stage(), 'zone');
  }
  assert.deepEqual(f.calls, []);
  f.move(153.01);
  await f.pin.tick();
  assert.equal(f.pin.id, 'id');
  f.move(153.02);
  await f.pin.tick();
  assert.equal(f.pin.id, null);
  f.move(153.03);
  await f.pin.tick();
  assert.deepEqual(f.calls, [
    ['start', { lon: 153.01, lat: -27 }],
    ['stop', { share_id: 'id' }],
    ['start', { lon: 153.03, lat: -27 }],
  ]);
  f.pin.stop();
  await f.pin.tick();
  assert.equal(f.stage(), 'off');
});
test('An in-zone opt-in can be cancelled and cannot carry over', async () => {
  const f = fixture();
  f.move(153);
  f.pin.enable(100000);
  assert.equal(f.stage(), 'zone');
  f.pin.stop();
  f.move(153.01);
  await f.pin.tick();
  f.pin.enable(null);
  f.advance(900000);

  f.move(153.01);
  await f.pin.tick();
  assert.equal(f.stage(), 'off');
  assert.deepEqual(f.calls, []);
});
test('Stale, inaccurate or background fixes never open a session', async () => {
  const f = fixture();
  f.move(153.01, 55);
  f.pin.enable(100000);
  await f.pin.tick();
  f.move(153.01);
  f.advance(9000);
  await f.pin.tick();
  f.background();
  f.move(153.01);
  await f.pin.tick();
  assert.deepEqual(f.calls, []);
});
test('Late starts are revoked after entering a zone or cancelling', async () => {
  for (const cancel of [false, true]) {
    let resolve;
    const f = fixture((name) => (name === 'start' ? new Promise((r) => (resolve = r)) : true));
    f.move(153);
    f.pin.enable(100000);
    f.move(153.01);
    const pending = f.pin.tick();
    if (cancel) f.pin.stop();
    else f.move(153);
    resolve('late');
    await pending;
    assert.equal(f.pin.id, null);
    assert.deepEqual(f.calls.at(-1), ['stop', { share_id: 'late' }]);
    assert.equal(f.stage(), cancel ? 'off' : 'zone');
  }
});
test('Failed connections retry without user input only while eligible', async () => {
  let tries = 0;
  const f = fixture(() => {
    if (!tries++) throw Error();
    return 'retry-id';
  });
  f.move(153);
  f.pin.enable(100000);
  f.move(153.01);
  await f.pin.tick();
  assert.equal(f.stage(), 'retry');
  f.advance(5000);
  await f.pin.tick();
  assert.equal(f.pin.id, 'retry-id');
  f.advance(5000);
  await f.pin.tick();
  assert.equal(f.pin.id, null);
  assert.equal(f.stage(), 'gps');
});

test('Sharing enabled while protected waits for exit even after a long stop', async () => {
  const f = fixture();
  f.move(153);
  f.pin.enable(100000);
  f.advance(1800000);
  f.move(153);
  await f.pin.tick();
  assert.equal(f.stage(), 'zone');
  assert.deepEqual(f.calls, []);
  f.move(153.01);
  await f.pin.tick();
  assert.equal(f.stage(), 'live');
  assert.deepEqual(f.calls, [['start', {lon:153.01,lat:-27}]]);
});
