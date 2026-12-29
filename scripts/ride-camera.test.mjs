import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('../rideCamera.js', import.meta.url));
const {rideZoom, nextZoomMode, rideCameraTimer, returnDelay, courseHeading, markerRotation} = await import('data:text/javascript;base64,'+source.toString('base64'));

function fixture(duration = 420) {
  let now = 0, id = 0;
  const queue = new Map(), log = [];
  const camera = rideCameraTimer(() => { log.push('glide'); return duration; },
    () => log.push('follow'), {
      setTimeout(fn, ms) { queue.set(++id, {fn, at: now + ms}); return id; },
      clearTimeout(key) { queue.delete(key); },
    });
  function tick(ms) {
    const end = now + ms;
    while (queue.size) {
      const [key, task] = [...queue].sort((a,b) => a[1].at-b[1].at)[0];
      if (task.at > end) break;
      queue.delete(key);
      now = task.at;
      task.fn();
    }
    now = end;
  }
  return {camera, log, tick};
}

test('directions override solo timing and respect open panels', () => {
  assert.equal(returnDelay({navigating:true,riding:true}),5000);
  assert.equal(returnDelay({riding:true}),10000);
  assert.equal(returnDelay({}),0);
  for(const key of ['fit','browsing','follow']) {
    assert.equal(returnDelay({navigating:true,[key]:true}),0);
    assert.equal(returnDelay({riding:true,[key]:true}),0);
  }
});

test('pinch, long hold and momentum reset time from final interaction', () => {
  const {camera,log,tick}=fixture();
  camera.touch();
  camera.configure(5000);
  camera.activity();
  tick(12000);
  camera.release();
  tick(4900);
  camera.activity();
  tick(4999);
  assert.deepEqual(log,[]);
  tick(1);
  assert.deepEqual(log,['glide']);
  tick(420);
  assert.deepEqual(log,['glide','follow']);
});

test('interrupting a glide prevents stale follow and permits a fresh return', () => {
  const {camera,log,tick}=fixture();
  camera.configure(5000);
  tick(5120);
  camera.touch();
  tick(1000);
  assert.deepEqual(log,['glide']);
  camera.release();
  tick(5420);
  assert.deepEqual(log,['glide','glide','follow']);
});

test('manual Locate, Fit Group, browsing, unmount and ride end cancel pending return', () => {
  for(const time of [4900,5100]) for(const cancel of [c=>c.cancel(),c=>c.configure(0)]) {
    const {camera,log,tick}=fixture();
    camera.configure(5000);
    tick(time);
    cancel(camera);
    tick(20000);
    assert.ok(!log.includes('follow'));
  }
});

test('foreground gets full countdown, reduced motion skips glide duration', () => {
  const {camera,log,tick}=fixture(0);
  camera.configure(10000);
  tick(9999);
  camera.foreground(false);
  tick(30000);
  camera.foreground(true);
  tick(9999);
  assert.deepEqual(log,[]);
  tick(1);
  assert.deepEqual(log,['glide','follow']);
});

test('GPS with no valid course retains last heading including true north', () => {
  for(const value of [undefined,null,NaN,-1,360]) assert.equal(courseHeading(123,value),123);
  assert.equal(courseHeading(130,0),0);
  assert.equal(courseHeading(null,284),284);
});

test('map zoom ratios hold as directions adapt to speed and approaching turns',()=>{
  for (const ref of [14,14.75,15,15.5,16,17]) {
    assert.equal(rideZoom(ref,'Normal'),ref);
    assert.equal(2**(rideZoom(ref,'Close')-ref),2);
    assert(Math.abs(2**(ref-rideZoom(ref,'Wide'))-1.5)<1e-10);
  }
});

test('each press cycles a single zoom step, wrapping back to normal', () => {
  let mode = 'Normal';
  for (let i = 0; i < 6; i++) {
    mode = nextZoomMode(mode);
    assert.equal(mode, ['Close', 'Wide', 'Normal'][i % 3]);
  }
  assert.equal(nextZoomMode(undefined), 'Normal');
});

test('the rider pointer stays forward in course-follow and rotates relative to the map otherwise', () => {
  assert.equal(markerRotation(105, 30, true, true), 0);
  assert.equal(markerRotation(105, 30, true, false), 75);
  assert.equal(markerRotation(105, 0, false, true), 105);
  assert.equal(markerRotation(105, 0, false, false), 105);
  assert.equal(markerRotation(0, 90, true, false), -90);
  assert.equal(markerRotation(null, 90, false, false), 0);
  assert.equal(markerRotation(240, undefined, false, false), 240);
});

test('quick taps advance before React repaints without interrupting camera follow', async () => {
  const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
  const start = app.indexOf('  const requestedZoom =');
  const end = app.indexOf('  const autoCamera =', start);
  assert.ok(start >= 0 && end > start);
  const setup = Function('nextZoomMode', 'rideZoom', 'follow', 'setZoomMode', 'cameraRef', `
    const useRef = current => ({current}), zoomMode = 'Normal', team = {setFit(){}};
    const hasLiveLocation = true, guidance = {zoom:15}, reducedMotion = {current:false}, autoCamera = {activity(){}};
    ${app.slice(start, end)}
    return cycleZoom;
  `);
  for (const follow of [false, true]) {
    const modes = [], zooms = [];
    const tap = setup(nextZoomMode, rideZoom, follow, mode => modes.push(mode),
      {current:{setCamera:opts => zooms.push(opts.zoomLevel)}});
    tap(); tap(); tap(); tap();
    assert.deepEqual(modes, ['Close','Wide','Normal','Close']);
    assert.deepEqual(zooms, follow ? [] : modes.map(mode => rideZoom(15, mode)));
  }
});
