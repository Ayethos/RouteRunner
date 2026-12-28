import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = (name) => readFile(new URL('../' + name, import.meta.url), 'utf8');
const {
  localKeys,
  ownedRides,
  migrateRides,
  purgeRider,
  consentSince,
  permittedFix,
  rideBatches,
} = await import(
  'data:text/javascript;base64,' +
    Buffer.from(await read('riderPrivacy.js')).toString('base64')
);
const A = 'trail:account:v1:a',
  B = 'trail:account:v1:b',
  G = 'trail:guest:v1';
function fixtures() {
  const data = new Map([
    [
      'rides:v1',
      JSON.stringify([
        { owner: A, date: 2, photoFile: 'ride-memory-saved-2-3.jpg' },
        { owner: B, date: 3 },
        { owner: G, date: 4 },
        { date: 5 },
      ]),
    ],
    ['routes:v1', 'unowned'],
    ['quick-places:v1', 'unowned'],
  ]);
  return {
    data,
    getAllKeys:async()=>[...data.keys()],
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => data.set(k, v),
    multiRemove: async (keys) => keys.forEach((k) => data.delete(k)),
  };
}
test('switching between A, guest and B never claims private or ambiguous entries', async () => {
  const store = fixtures();
  await Promise.all([A, G, B, A].map((owner) => migrateRides(store, owner)));
  assert.equal(
    new Set([A, G, B].flatMap((o) => Object.values(localKeys(o)))).size,
    12,
  );
  for (const owner of [A, G, B]) {
    const k = localKeys(owner);
    const raw = await store.getItem(k.RIDES_KEY);
    assert.deepEqual(
      JSON.parse(raw).map((r) => r.owner),
      [owner],
    );
    assert.equal(ownedRides(raw, 'other').length, 0);
    assert.equal(await store.getItem(k.QUICK_PLACES_KEY), null);
    assert.equal(await store.getItem(k.ROUTES_KEY), null);
    assert.equal(await store.getItem(k.DISCOVERY_PERMISSION_KEY), null);
  }
  assert.deepEqual(JSON.parse(await store.getItem('rides:v1')), [{ date: 5 }]);
});
test('interrupted history migration retries without duplicating rides', async () => {
  const store = fixtures(),
    write = store.setItem;
  store.setItem = async (k, v) => {
    if (k === 'rides:v1') throw Error('disk full');
    await write(k, v);
  };
  await assert.rejects(migrateRides(store, A));
  store.setItem = write;
  await migrateRides(store, A);
  assert.equal(
    JSON.parse(await store.getItem(localKeys(A).RIDES_KEY)).length,
    1,
  );
});
test('purge removes only the deleted account and its photo and private zones', async () => {
  const store = fixtures(),
    removed = [];
  await migrateRides(store, B);
  store.data.set(A, 'roads');
  store.data.set(B, 'roads');
  for (const owner of [A, B, G])
    await store.setItem(localKeys(owner).QUICK_PLACES_KEY, 'home');
  await purgeRider(
    store,
    { deleteItemAsync: async (key) => removed.push(key) },
    {
      documentDirectory: 'files/',
      deleteAsync: async (name) => removed.push(name),
    },
    'a',
  );
  assert.deepEqual(removed, [
    'files/ride-memory-saved-2-3.jpg',
    'privacy.v1.a',
    'privacy.v1.a.overlay',
  ]);
  for (const k of [A, ...Object.values(localKeys(A))])
    assert.equal(await store.getItem(k), null);
  assert.equal(await store.getItem(B), 'roads');
  assert.equal(await store.getItem(localKeys(G).QUICK_PLACES_KEY), 'home');
  assert.equal(
    ownedRides(await store.getItem(localKeys(B).RIDES_KEY), B).length,
    1,
  );
});
test('replay respects both consent at capture and the current grant', () => {
  assert.equal(consentSince('allow'), null);
  assert.equal(consentSince('deny'), null);
  assert.equal(permittedFix({ timestamp: 700 }, 500, 600), true);
  assert.equal(
    permittedFix({ timestamp: 700, discoveryEnabled: false }, 500, 600),
    false,
  );
  assert.equal(
    permittedFix({ timestamp: 700, discoveryEnabled: true }, 800, 600),
    false,
  );
  assert.equal(permittedFix({ timestamp: 700 }, null, 600), false);
  const batch = (rideId) => ({ samples: [{ rideId }] });
  assert.deepEqual(
    rideBatches([
      batch(null),
      batch(123),
      { samples: [{ rideId: 1 }, { rideId: 2 }] },
    ]),
    [batch(123)],
  );
});
test('idle map and paused samples never enter the road matching queue', async () => {
  const src = await read('App.js'),
    ref = (current) => ({ current });
  const ctx = {
    useCallback: (f) => f,
    ridingRef: ref(false),
    rideStartedAt: ref(10),
    lastRecordedTime: ref(0),
    lastPtRef: ref(null),
    speedWindow: ref({}),
    statsRef: ref({ meters: 0, top: 0 }),
    rideLineRef: ref([]),
    recovering: ref(false),
    pendingSamples: ref([]),
    recordingBreaks:ref([]),discoveryBreaks: ref([]),
    permittedFix,
    discoveryStart: ref(2),
    discoveryAllowed: ref(true),
    GEOAPIFY_TEST_KEY: 'fake',
    telemetry: ref({}),
    rest: ref({ enabled: false }),
    sample() {},
    flushSamples() {},
    speedSample: () => null,
    distM: () => 20,
  };
  const fix = Function(
    ...Object.keys(ctx),
    src.slice(
      src.indexOf('  const onLocation ='),
      src.indexOf('  const roadFrame='),
    ) + 'return onLocation;',
  )(...Object.values(ctx));
  const send = (timestamp, discoveryEnabled) =>
    fix({
      timestamp,
      discoveryEnabled,
      coords: { latitude: -27, longitude: 153, accuracy: 4, speed: 10 },
    });
  send(1000);
  ctx.ridingRef.current = true;
  send(4000, false);
  send(7000, true);
  ctx.ridingRef.current = false;
  send(10000);
  assert.deepEqual(
    ctx.pendingSamples.current.map((p) => p.seconds),
    [7],
  );
});
for (const [slug, file] of [['privacy', 'privacyPolicy.json'], ['terms', 'termsOfUse.json']]) {
  test('bundled ' + slug + ' and website agree', async () => {
    const page = await read('web/auth/' + slug + '/index.html');
    const other = slug === 'terms' ? 'privacy' : 'terms';
    assert.ok(page.includes('href="../' + other + '/"'));
    assert.ok(page.includes('mailto:support@joyrydeapp.com'));
    assert.ok((await read('web/auth/support/index.html')).includes('href="../' + slug + '/"'));
    assert.ok((await read('PrivacyLink.js')).includes("'./" + file + "'"));
    const copy = Array.from(
      page.matchAll(/<(h2|p|li)>(.*?)<\/(?:h2|p|li)>/g),
      ([, type, s]) => [
        type,
        s
          .replaceAll('<br>', '\n')
          .replace(/<[^>]+>/g, '')
          .replaceAll('&amp;', '&'),
      ],
    );
    assert.ok(copy.length > 10);
    assert.deepEqual(JSON.parse(await read(file)), copy);
  });
}
