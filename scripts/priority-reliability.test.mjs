import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = (file) =>
  readFile(new URL('../' + file + '.js', import.meta.url), 'utf8');
const load = async (f) =>
  import(
    'data:text/javascript;base64,' +
      Buffer.from(await source(f)).toString('base64')
  );
const chat = await load('chatState'),
  rec = await load('rideRecovery'),
  push = await load('pushRegistration'),
  flow = await load('rideFlow');
const app = await source('App');
const slice = (s, start, end) => {
  const a = s.indexOf(start),
    b = s.indexOf(end, a);
  assert(a >= 0 && b > a);
  return s.slice(a, b);
};
function memory() {
  const data = new Map();
  return {
    data,
    getAllKeys: async () => [...data.keys()],
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => data.set(k, v),
    removeItem: async (k) => data.delete(k),
  };
}
for (const count of [0, 1, 50, 51, 200]) {
  test(
    'read from first unread among ' + count + ' sparse messages, then a burst',
    async () => {
      const rows = Array.from({ length: count }, (_, i) => ({ id: 3 * i + 1 }));
      const fetch = async ({ before = Infinity }) => ({
        read: 0,
        rows: rows.filter((m) => m.id < before).slice(-50),
      });
      const page = await chat.loadThread(fetch, [], () => true);
      assert.deepEqual(page.rows, rows);
      const seen = new Set(rows.slice(1).map((m) => m.id));
      assert.equal(chat.readThrough(rows, 0, seen), 0);
      seen.add(1);
      assert.equal(chat.readThrough(rows, 0, seen), rows.at(-1)?.id ?? 0);
      rows.push(...Array.from({ length: 112 }, (_, i) => ({ id: 1100 + i })));
      assert.deepEqual(
        (await chat.loadThread(fetch, page.rows, () => true)).rows,
        rows,
      );
    },
  );
}
test('incoming message during paging, duplicate IDs and own rows', async () => {
  let calls = 0;
  const rows = Array.from({ length: 67 }, (_, i) => ({ id: 10 + i }));
  const fetch = async ({ before = Infinity }) => {
    if (++calls === 2) rows.push({ id: 111 });
    return { read: 11, rows: rows.filter((r) => r.id < before).slice(-50) };
  };
  const { rows: first } = await chat.loadThread(fetch, [], () => true);
  assert.equal(first.length, 67);
  assert.deepEqual(
    (await chat.loadThread(fetch, first, () => true)).rows,
    rows,
  );
  assert.equal(
    chat.readThrough(
      [{ id: 1, own: true }, { id: 4 }, { id: 8 }, { id: 12 }],
      0,
      new Set([4, 12]),
    ),
    4,
  );
});
test('reopening a thread restores one pending photo with original retry ID and private draft', async () => {
  const store = memory(),
    p = chat.threadKey('A', true, 'X');
  const item = {
    sent_at: 'today',
    body: 'hello',
    photo: '/9j/image',
    client_id: 'original',
  };
  await chat.cacheItem(store, p, 'draft', { body: 'editing' });
  await chat.cacheItem(store, p, item.client_id, item);
  await chat.cacheItem(store, p, item.client_id, item);
  assert.deepEqual((await chat.readCache(store, p)).pending, [
    { ...item, failed: true },
  ]);
  for (const q of [
    chat.threadKey('B', true, 'X'),
    chat.threadKey('A', false, 'X'),
    chat.threadKey('A', true, 'Y'),
  ])
    assert.deepEqual(await chat.readCache(store, q), {
      draft: {},
      pending: [],
    });
  await chat.cacheItem(store, p, item.client_id, null);
  assert.equal((await chat.readCache(store, p)).draft.body, 'editing');
  store.data.set(p + 'draft', JSON.stringify({ expires: 1, data: item }));
  await chat.sweepChat(store, 'A');
  assert.equal(store.data.size, 0);
});
test('leaving a group clears queued drafts and photos in only that account and group', async () => {
  const store = memory();
  const group = chat.threadKey('A', false, 'X');
  const keep = [chat.threadKey('A', false, 'XY'), chat.threadKey('A', true, 'X'), chat.threadKey('B', false, 'X')];
  const writes = [...keep, group].map(prefix => chat.cacheItem(store, prefix, 'draft', {body:'text'}));
  writes.push(chat.cacheItem(store, group, 'retry', {photo:'pending'}));
  await Promise.all([...writes, chat.clearThread(store, 'A', 'X')]);
  assert.deepEqual(await chat.readCache(store, group), {draft:{}, pending:[]});
  for (const prefix of keep) assert.equal((await chat.readCache(store, prefix)).draft.body, 'text');
});
test('recording slots survive storage full, switch and interrupted draft', async () => {
  const store = memory(),
    active = 'active-ride:v1',
    pending = 'pending-ride-save:v1';
  const raw = JSON.stringify({ owner: 'A', startedAt: 121 });
  store.data.set(active, raw);
  store.data.set(pending, raw);
  let paused = false;
  await assert.rejects(
    rec.reconcileRecorder(
      {
        ...store,
        setItem: async () => {
          throw Error('full');
        },
      },
      'B',
      async () => {
        paused = true;
      },
    ),
  );
  assert(paused);
  assert.equal(store.data.get(active), raw);
  await rec.reconcileRecorder(store, 'B', async () => {});
  assert(!store.data.has(active) && !store.data.has(pending));
  await rec.reconcileRecorder(store, 'A', async () => {});
  assert.deepEqual([...store.data.values()], [raw, raw]);
});
test('silent task, delayed duplicate batch, foreign session, final drain', () => {
  const fix = (t) => ({ timestamp: t, coords: { accuracy: 6 }, rideId: 1 });
  const a = rec.combineFixes(
    [],
    [fix(1000), fix(5000), fix(9000), { ...fix(1200), rideId: 2 }],
    1,
    0,
    12000,
    false,
  );
  assert.deepEqual(
    a.journal.map((f) => f.timestamp),
    [1000, 5000],
  );
  assert.equal(a.pending.length, 1);
  const b = rec.combineFixes(
    [fix(1000), fix(5000), fix(9000)],
    a.pending,
    1,
    5000,
    12000,
    true,
  );
  assert.deepEqual(b.locations, [fix(9000)]);
  assert.equal(b.journal.length, 0);
  assert.deepEqual(
    rec.combineFixes([], a.pending, 1, 5000, 12000, true).locations,
    [fix(9000)],
  );
});
test('recap breaks at 90m outage but keeps valid sparse travel and legacy fallback', () => {
  const split = Function(
    'distM',
    slice(app, 'function splitRecordedPath', 'const fmtTime') +
      'return splitRecordedPath',
  )((a, b) => Math.abs(a - b));
  assert.deepEqual(split([1, 251, 341, 371], [2]), [
    [1, 251],
    [341, 371],
  ]);
  assert.deepEqual(split([1, 251, 341, 371]), [[251, 341, 371]]);
});
test('wrong pass is insufficient and catch-up needs both bearings', async () => {
  const fix = {
    along: 275,
    offset: 5100,
    distance: 20,
    error: 5,
    accuracy: 9,
    stopError: 3,
    gap: 1,
  };
  assert(!flow.passedStop(fix));
  assert(flow.passedStop({ ...fix, along: 5080 }));
  const { interceptMeters } = await load('rideReliability');
  for (const bearing of [undefined, -1, null, Infinity, 360, 180]) {
    assert.equal(
      interceptMeters(
        { moving: true, bearing },
        { meters: 550, distance: 15, bearing: 0 },
        5000,
      ),
      null,
    );
    assert.equal(
      interceptMeters(
        { moving: true, bearing: 0 },
        { meters: 550, distance: 15, bearing },
        5000,
      ),
      null,
    );
  }
});
test('rejoin uses ordered public shaping ahead, required stops and toll preference', async () => {
  let request;
  const courseDirections = Function(
    'planRoadRoute',
    'buildDirections',
    slice(app, 'const toRad =', 'const LIVE_DISCOVERY_MAX_POINTS') +
      slice(app, 'function routeOffsets(', 'async function planRoadRoute(') +
      slice(
        app,
        'async function courseDirections(',
        'async function recoverDirections(',
      ) +
      'return courseDirections',
  )(
    async (points, _, through, avoid) => {
      request = { points, through, avoid };
      return {
        steps: [],
        lines: points.slice(1).map((p, i) => [points[i], p]),
      };
    },
    async (_, remaining) => ({ remaining }),
  );
  const start = [153, -27],
    mid = [153.05, -27],
    end = [153.05, -27.05],
    here = [153.01, -26.99];
  const result = await courseDirections(
    here,
    {
      lines: [
        [start, mid],
        [mid, end],
      ],
      waypoints: [start, mid, end],
      avoidTolls: true,
    },
    900,
    [mid, end],
    {},
  );
  assert(request.avoid && request.through);
  assert(request.points[1][0] > 153.01);
  assert.equal(request.points[result.realLegs[0] + 1], mid);
  assert.deepEqual(result.remaining, [mid, end]);
  assert.equal(request.points.at(-1), end);
});
test('wrong-account and removed group notifications are ignored', async () => {
  const data = { owner: 'a', kind: 'roomMessage', roomId: 'group' };
  assert.equal(await push.currentNotice(data, 'b', () => assert.fail()), false);
  assert.equal(await push.currentNotice(data, 'a', async () => []), false);
  assert.equal(
    await push.currentNotice(data, 'a', async () => [
      { id: 'group', accepted: true },
    ]),
    true,
  );
});
test('offline logout retries only the old registration receipt', async () => {
  const store = memory(),
    request = async () => ({ receipt: 'old' });
  await push.registerPush(store, 'a', 'dev', request, () => true);
  await push.releasePush(store, 'a', request);
  const prior = global.fetch;
  try {
    global.fetch = async () => {
      throw Error('offline');
    };
    await assert.rejects(push.retryRemovals(store, 'test', 'key'));
    await push.registerPush(
      store,
      'b',
      'dev',
      async () => ({ receipt: 'new' }),
      () => true,
    );
    global.fetch = async (_, body) => {
      assert.deepEqual(JSON.parse(body.body), { receipt: 'old' });
      return { ok: true };
    };
    await push.retryRemovals(store, 'test', 'key');
    assert.equal(store.data.size, 1);
    assert.equal(
      JSON.parse(store.data.get('joyryde.route-push:b')).receipt,
      'new',
    );
  } finally {
    global.fetch = prior;
  }
});
test('simultaneous 401s rotate once and reject a changed identity', async () => {
  const src = await source('AccountGate');
  let calls = 0;
  const session = { access_token: 'expired', user: { id: 'A' } },
    currentSession = { current: session };
  const api = Function(
    'session',
    'currentSession',
    'fetch',
    'authRequest',
    "const useCallback=f=>f,writing={current:false},refreshing={current:null},setBusy=()=>{},setSession=()=>{},AUTH_URL='',AUTH_KEY='',SESSION_KEY='',secureOptions={},SecureStore={getItemAsync:async()=>1,setItemAsync:async()=>{}};" +
      slice(src, '  const accountData =', '  const requestHandle =') +
      'return accountData;',
  )(
    session,
    currentSession,
    async (_, options) => ({
      status: options.headers.Authorization === 'Bearer fresh' ? 200 : 401,
      json: async () => ({}),
    }),
    async () => {
      calls++;
      return { ...session, access_token: 'fresh' };
    },
  );
  const all = await Promise.all(
    Array.from({ length: 8 }, () => api('x', 'GET')),
  );
  assert.equal(calls, 1);
  assert(all.every((r) => r.status === 200));
  currentSession.current = { user: { id: 'B' } };
  await assert.rejects(api('x', 'GET'), /changed/);
});
test('Australia coverage, boundaries and offline states are distinct', async () => {
  const { coveredPoint, supportedCell, coverageStatus } =
    await load('roadCoverage');
  assert(coveredPoint([153, -27.5]));
  assert(!coveredPoint([-74, 40]));
  for (const k of ['1250/6660', '1249/6659', '1160/5917'])
    assert(supportedCell(k));
  const key = '1250/6660',
    state = { generation: 2, checked: new Map() };
  assert.equal(coverageStatus(['2600/2120'], state), 'unsupported');
  assert.equal(coverageStatus([key], state), 'processing');
  for (const issue of ['missing', 'offline']) {
    state.checked.set(key, { issue });
    assert.equal(coverageStatus([key], state), issue);
  }
  state.checked.set(key, { generation: 2 });
  assert.equal(coverageStatus([key], state), '');
});
test('raw matches cannot inflate verified achievements or duplicate road XP', async () => {
  const { rideRoads, creditVerified, summary, roadXP } =
    await load('riderStats');
  const ride = {
    junctionVerification: true,
    startedAt: 1,
    owner: 'a',
    unlockCount: 700,
    roadsStart: 100,
    roadsEnd: 100,
  };
  assert.equal(rideRoads(ride), 0);
  const later = creditVerified(ride, [
    ['j', 1],
    ['j', 1],
  ]);
  assert.equal(summary([later, later], 'a').total.unlocks, 1);
  assert.equal(roadXP(later.roadsEnd), 151);
});
