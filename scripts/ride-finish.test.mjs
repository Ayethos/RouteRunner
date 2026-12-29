import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
const handlers = app.slice(app.indexOf('  const saveFinishedRide ='), app.indexOf('  const restoreRide ='));
const ref = current => ({ current });
const noop = () => {};

// Exercise the map's actual handlers with a controllable journal and archive.
function recording(overrides = {}) {
  const events = [];
  const deps = {
    finishingRideRef: ref(false), ridingRef: ref(true), backgroundRideRef: ref(false),
    rideStartedAt: ref(100), statsRef: ref({meters: 125}), pausedMs: ref(0), rest: ref({ms:0}),
    rideLineRef: ref([[1,2],[3,4]]), recordingBreaks: ref([]), discoveryBreaks: ref([]),
    initialXP: ref({roads:0}), delayedCredits: ref({roads:0,xp:0}), knownRoads: ref(new Set()),
    rideUnlocks: ref(new Map()), appliedRideBatches: ref(new Set()), rideMatchingFailed: ref(false),
    offlineBatches: ref([]), joinedGroups: ref([]), sessions: ref([]), telemetry: ref({}),
    rideBike: ref(null), commute: ref(null), encounterRide: ref(null), foregroundBuffer: ref([]),
    liveDiscoveryRef: ref({}), backgroundWrites: Promise.resolve(), matchQueue: ref(Promise.resolve()),
    friends: {stop:noop}, liveGroup: {exit:async () => {}}, stopDirections: noop, feedback: noop,
    persistForeground: noop, flushSamples: noop, drainBackground: async () => {},
    groupsAtFinish: () => [], roadXP: Number, origin:null, destination:null, quickPlaces:{}, recentPlaces:[],
    defaultRideTitle: () => 'Ride', rideKey: r => r.startedAt, rideLocationKey: String,
    GEOAPIFY_TEST_KEY:'', junctionTilesEnabled:false, trailKey:'owner', ACTIVE_RIDE_KEY:'active',
    PENDING_RIDE_SAVE_KEY:'pending', addRecording:(all,row) => [row,...all],
    AsyncStorage:{
      setItem:async () => events.push('draft'), getAllKeys:async () => [],
      multiRemove:async () => events.push('cleanup'),
    },
    updateRides:async change => events.push(change([])[0].deletedAt ? 'deleted' : 'saved'),
    Alert:{alert:title => events.push(title)}, setRecordingNotice: noop, setRiding: noop,
    setLiveDiscoveryLines:noop, setRideEndPrompt:noop, setShareRide:noop, setRideMenu:noop,
    setFollow:noop, setFreshRecapKey:noop, setInterrupted:() => events.push('recover'),
    setEndOptions:open => events.push(open ? 'open' : 'close'),
    setSavingRide:busy => events.push(busy ? 'busy' : 'idle'),
    setRecapRide:r => { if (r) events.push('recap'); }, setLibraryView:v => events.push(v),
    ...overrides,
  };
  const actions = Function(...Object.keys(deps),
    'let pendingRideSave; const setPendingRideSave = value => pendingRideSave = value;\n' +
    handlers + 'return {endRide,retryRideSave};')(...Object.values(deps));
  return {...actions, events, deps};
}

test('neither finish prompt presents a second native modal on the way to the recap', () => {
  assert.doesNotMatch(app, /<Modal\b[^>]*visible=\{[^}]*(?:endOptions|showEndOptions|interrupted)/);
  assert.match(app, /showEndOptions = riding && endOptions && !savingRide/);
  assert.match(app, /pointerEvents="none" style=\{styles.rideSaving\}/);
});

test('an immediate save closes the prompt, commits history and only then opens the recap', async () => {
  const ride = recording();
  await ride.endRide();
  await ride.retryRideSave();
  assert.deepEqual(ride.events, ['close','busy','draft','saved','cleanup','recap','rides','idle']);
});

test('a slow archive write cannot open the recap early or save twice', async () => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const ride = recording({updateRides: () => waiting});
  const finish = ride.endRide();
  await ride.endRide(true);
  await new Promise(resolve => setImmediate(resolve));
  await ride.retryRideSave();
  assert.deepEqual(ride.events, ['close','busy','close','draft']);
  release();
  await finish;
  assert.deepEqual(ride.events.slice(4), ['cleanup','recap','rides','idle']);
});

test('a failed write retains the summary, releases controls and retries the same ride', async () => {
  const attempts = [];
  const ride = recording({updateRides:async change => {
    attempts.push(change([])[0]);
    if (attempts.length === 1) throw Error('Storage full');
  }});
  await ride.endRide();
  assert.deepEqual(ride.events, ['close','busy','draft','Ride could not be saved','idle']);
  await ride.retryRideSave();
  assert.equal(attempts[0], attempts[1]);
  assert.deepEqual(ride.events.slice(-6), ['busy','draft','cleanup','recap','rides','idle']);
});

test('a failed final GPS read keeps recording and allows a new finish attempt', async () => {
  let fail = true;
  const ride = recording({drainBackground:async () => { if (fail) throw Error('Read failed'); }});
  await ride.endRide();
  assert.equal(ride.deps.ridingRef.current, true);
  assert.equal(ride.deps.finishingRideRef.current, false);
  assert.deepEqual(ride.events, ['close','busy','Could not finish ride','idle']);
  fail = false;
  await ride.endRide();
  assert.equal(ride.events.at(-2), 'rides');
});

test('a summary error after recording stops offers recovery and leaves the journal intact', async () => {
  const ride = recording({defaultRideTitle:() => { throw Error('Invalid place'); }});
  await ride.endRide();
  assert.deepEqual(ride.events, ['close','busy','recover','Could not finish ride','idle']);
  assert.equal(ride.deps.finishingRideRef.current, false);
});

test('delete returns to an interactive map without a recap', async () => {
  const ride = recording();
  await ride.endRide(true);
  assert.deepEqual(ride.events, ['close','busy','draft','deleted','cleanup','idle']);
});
