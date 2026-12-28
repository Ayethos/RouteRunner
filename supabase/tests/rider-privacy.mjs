// Run at the repository root with @electric-sql/pglite. Local data only.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const db = new PGlite();
const sql = (s) => db.exec(s);
const query = async (s, args = []) => (await db.query(s, args)).rows;
let step = 'init';
try {
  await sql(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select current_setting('test.me',true)::uuid$$;
create schema realtime;create table realtime.messages(extension text,topic text);
create function realtime.topic() returns text language sql as $$select ''::text$$;
create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$select null::void$$;
create table deliveries(payload jsonb);create schema net;create schema extensions; create function net.http_post(url text,body jsonb,headers jsonb default '{}',timeout_milliseconds integer default 0) returns bigint language sql as $$insert into public.deliveries values(body);select 1::bigint$$;`);
  const files = fs.readdirSync('supabase/migrations').sort();
  for (step of [
    'schema/road_backups.sql',
    ...files.map((f) => 'migrations/' + f),
  ]) {
    const s = fs
      .readFileSync('supabase/' + step, 'utf8')
      .replace(
        'create extension if not exists pg_net with schema extensions;',
        '',
      );
    await sql(s);
  }
  console.log('loaded road schema +', files.length, 'migrations');
  step = 'scenario';
  const ids = ['01', '02', '03'].map(
    (k) => '00000000-0000-4000-b000-0000000000' + k,
  );
  for (const [i, id] of ids.entries())
    await sql(
      `insert into auth.users values('${id}');insert into public.rider_handles(user_id,handle) values('${id}','rider${i}')`,
    );
  const me = (i) => sql(`set test.me='${ids[i]}'`);
  const call = async (fn, op, a = {}) =>
    (
      await query('select public.' + fn + '($1,$2::jsonb) v', [
        op,
        JSON.stringify(a),
      ])
    )[0].v;
  const room = (op, args) => call('rider_rooms', op, args);
  await me(0);
  const g = await room('create', { name: 'Sunday' });

  step = 'live audience';
  const key = { room: g };
  const token = await room('plus:link', key);
  await me(1);
  await room('plus:joinLink', { token });
  await me(0);
  step = 'push ownership and receipt rotation';
  const reg = async () =>
    (
      await query(
        "select public.rider_route_push('register','ExpoPushToken[device12345]') v",
      )
    )[0].v.receipt;
  const r1 = await reg();
  await me(1);
  const r2 = await reg();
  assert.notEqual(r1, r2);
  await query('select public.retire_push_registration($1)', [r1]);
  assert.equal(
    (await query('select user_id from joyryde_private.route_push_tokens'))[0]
      .user_id,
    ids[1],
  );
  await me(0);
  step = 'chat pagination';
  await query(
    "insert into joyryde_private.riding_room_messages(room,sender,body,sent_at) select $1,$2,'test '||i,now()-interval '1 hour' from generate_series(1,65) i",
    [g, ids[0]],
  );
  await me(1);
  const first = (await room('plus:thread', key)).rows;
  const notices = (await query('select payload from deliveries')).flatMap(
    (row) => row.payload,
  );
  assert(
    notices.some(
      (n) => n.data?.kind === 'roomMessage' && n.data?.owner === ids[1],
    ),
  );
  assert(notices.every((n) => !n.body.includes('test ')));
  assert.equal(first.length, 50);
  assert.equal(first[0].body, 'test 16');
  const second = (await room('plus:thread', { ...key, before: first[0].id }))
    .rows;
  assert.equal(second.length, 15);
  assert.equal(second[0].body, 'test 1');
  const counts = (
    await query('select public.rider_room_unread($1,$2) v', [g, second[2].id])
  )[0].v;
  assert.equal(counts[g], 62);
  await me(0);
  await query('select public.retire_push_registration($1)', [r2]);
  assert.equal(
    (await query('select user_id from joyryde_private.route_push_tokens'))
      .length,
    0,
  );
  const a = [153, -27],
    b = [153.03, -27];
  async function plan() {
    const revision = (await room('dashboard', key)).revision;
    await room('route', {
      room: g,
      revision,
      meetup: { point: a, label: 'Test park' },
      reviewed: true,
      route: {
        name: 'Test',
        waypoints: [a, b],
        lines: [[a, b]],
        originType: 'fixed',
      },
      departure_at: new Date(Date.now() + 3600000).toISOString(),
    });
    key.revision = (await room('dashboard', { room: g })).revision;
    await room('depart', key);
    await room('sync', { ...key, phase: 'riding', lon: a[0], lat: a[1] });
  }
  await plan();
  const expectPins = async (n) => {
    assert.equal((await room('pins', key)).length, n);
    assert.equal((await room('sync', key)).pins.length, n);
  };
  await me(1);
  await expectPins(0);
  await room('status', { ...key, status: 'going' });
  assert.equal((await room('dashboard', key)).joined, true);
  await expectPins(1);
  await me(0);
  await expectPins(0);
  await room('sync', { ...key, phase: 'riding', private: true });
  await me(1);
  await expectPins(0);
  await me(0);
  await room('sync', { ...key, phase: 'riding', lon: a[0], lat: a[1] });
  await me(1);
  await expectPins(1);
  await sql(
    "insert into joyryde_private.rider_blocks values('" +
      ids[0] +
      "','" +
      ids[1] +
      "')",
  );
  await expectPins(0);
  await sql('delete from joyryde_private.rider_blocks');
  await room('withdraw', key);
  await expectPins(0);
  await room('sync', { ...key, phase: 'riding', private: true });
  await expectPins(1);
  await room('stop', key);
  await expectPins(0);
  await room('status', { ...key, status: 'going' });
  await expectPins(1);
  const old = { ...key };
  step = 'rejoin, repeat submission, plan replacement and closure';
  const sharePart = (recording, metres, roads) =>
    room('plus:contribute', { ...old, recording, metres, roads });
  await sharePart('a', 12345, 12);
  await room('sync', { ...key, phase: 'riding', private: true });
  await room('stop', key);
  await sharePart('b', 700, 1);
  await sharePart('a', 12345, 12);
  const recap = await room('plus:results', { ...old, recording: 'b' });
  assert.equal(recap.people.find((p) => p.own).metres, 13045);
  assert.equal(recap.people.find((p) => p.own).roads, 13);
  assert.deepEqual(recap.segment, { metres: 700, roads: 1 });
  await me(0);
  await plan();
  await me(1);
  const ended = async (k) =>
    (await room('plus:results', k)).people.every((p) => !!p.ended);
  assert(await ended(old));
  await sharePart('b', 705, 1);
  assert(await ended(old));
  assert.equal(
    (await room('plus:results', old)).people.find((p) => p.own).metres,
    13050,
  );
  const closed = { ...key };
  await me(0);
  await room('close', closed);
  assert(await ended(closed));
  await assert.rejects(room('close', closed));
  assert.equal(
    (await room('sync', { ...closed, phase: 'riding' })).closed,
    true,
  );
  assert(await ended(closed));

  await me(0);
  await plan();
  await me(1);
  await expectPins(0);
  assert.equal((await room('pins', old)).length, 0);
  await me(2);
  await assert.rejects(room('pins', key));
  step = 'moderation';
  await sql(
    "insert into joyryde_private.photo_moderators values('" + ids[2] + "')",
  );
  const review = async (op, id = null) =>
    (await query('select public.rider_report_review($1,$2) as v', [op, id]))[0]
      .v;
  const report = async (kind, body, photo) => {
    await assert.rejects(review('queue'));
    await me(2);
    const item = (await review('queue')).find((r) => r.item_kind === kind);
    assert(item);
    assert.deepEqual(await review('inspect', item.id), { body, photo });
    assert.equal(await review('remove', item.id), true);
    assert.equal(await review('inspect', item.id), false);
    await me(0);
  };
  const abusive = 'I will kill you';
  const msg = { ...key, body: 'Group image', photo: '/9j/test', key: 'first' };
  await me(1);
  await assert.rejects(room('plus:send', { ...msg, body: abusive }), /abusive/);
  const posted = await room('plus:send', msg);
  await me(0);
  await room('report', { room: g, id: posted.id });
  await report('room', msg.body, msg.photo);
  await assert.rejects(room('plus:photo', { room: g, message: posted.id }));
  await assert.rejects(room('plus:send', { ...msg, key: 'retry' }), /photo/);
  await sql(
    "insert into joyryde_private.friendships values('" +
      ids[0] +
      "','" +
      ids[1] +
      "',true)",
  );
  const dm = (i, op, data) =>
    call('friend_chat', op, { peer: ids[i], ...data });
  await me(1);
  await assert.rejects(dm(0, 'send', { key: 't', body: abusive }), /abusive/);
  const direct = await dm(0, 'send', {
    key: 'd',
    body: 'Private',
    photo: '/9j/abcd',
  });
  await me(0);
  await dm(1, 'report', { message: direct.id });
  await report('direct', 'Private', '/9j/abcd');
  await assert.rejects(dm(1, 'photo', { message: direct.id }));
  const feed = (op, data = {}) => call('ride_activity', op, data);
  await me(1);
  await assert.rejects(feed('post', { body: abusive }), /abusive/);
  await feed('post', { body: 'My ride', photo: '/9j/feed' });
  const post = (await feed('list'))[0].id;
  await assert.rejects(feed('reply', { post, body: abusive }), /abusive/);
  await feed('reply', { post, body: 'Comment' });
  await me(0);
  const comment = (await feed('list'))[0].comments[0].id;
  await feed('report', { post, comment });
  await report('comment', 'Comment', null);
  await feed('report', { post });
  await report('post', 'My ride', '/9j/feed');
  assert.equal((await feed('list')).length, 0);
  step = 'account deletion';
  step = 'send owner photo';
  const privateMsg = await room('plus:send', {
    ...key,
    body: 'Test picture',
    key: 'owner',
    photo: '/9j/owner',
  });
  step = 'pin';
  await room('plus:pin', { room: g, message: privateMsg.id });
  await room('plus:picture', { room: g, photo: '/9j/room' });
  await me(1);
  await room('plus:send', {
    room: g,
    key: 'reply',
    message: privateMsg.id,
    body: 'Keep this reply',
  });
  step = 'erase';
  await sql("delete from auth.users where id='" + ids[0] + "'");
  const packet = await room('plus:thread', { room: g });
  assert(!packet.pin);
  assert.deepEqual(
    packet.rows.map((r) => r.body),
    ['Keep this reply'],
  );
  await assert.rejects(room('plus:photo', { room: g, message: privateMsg.id }));
  assert.equal((await room('dashboard', { room: g })).route, null);
  assert.equal((await room('list', {}))[0].picture, null);
  assert.equal(
    (
      await query(
        'select count(*)::int n from joyryde_private.riding_room_messages where photo is not null',
      )
    )[0].n,
    0,
  );
  console.log(
    'PASS audience, withdrawal, late join, block, privacy, revision, content filtering, item review and account deletion',
  );
} catch (e) {
  console.error(step, e.message, e.detail, e.where);
  process.exitCode = 1;
} finally {
  await db.close();
}
