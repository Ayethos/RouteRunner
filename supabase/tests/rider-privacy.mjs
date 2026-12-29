import {createHash} from 'node:crypto';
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
    const upgrade=step.endsWith('_quality_and_awards.sql') && process.argv.includes('--upgrade');
    const old='10000000-0000-4000-b000-000000000001';
    if(upgrade)await sql(`insert into auth.users values('${old}');insert into joyryde_private.rider_awards(rider,ids) values('${old}',array[0,4,17,32]);`);
    await sql(s);
    if(upgrade){
      assert.deepEqual(await query('select ids,verified from joyryde_private.rider_awards where rider=$1',[old]),[{ids:[0,4,17,32],verified:[]}]);
      await sql(`delete from auth.users where id='${old}'`);
    }
  }
  console.log('loaded road schema +', files.length, 'migrations');
  // Capture every final application routine after replaying migrations. This
  // catches silent no-op edits in historical function-body patch migrations.
  const functions=await query(`select n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')' signature,
    pg_get_functiondef(p.oid) body, p.prosecdef privileged,
    has_function_privilege('anon',p.oid,'execute') guest,
    has_function_privilege('authenticated',p.oid,'execute') member
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','joyryde_private') and p.prokind='f'
    order by 1`);
  const snapshot='supabase/schema/routines.manifest.json';
  const content=JSON.stringify(functions.map(({body,...permissions})=>({
    ...permissions,sha256:createHash('sha256').update(body.trim()).digest('hex')
  })),null,2)+'\n';
  if(process.argv.includes('--print-routines'))console.log(functions.map(f=>f.body.trim()+';').join('\n'));
  if(process.argv.includes('--refresh-routines'))fs.writeFileSync(snapshot,content);
  if(fs.readFileSync(snapshot,'utf8')!==content) throw Error('Routine drift. Review the generated diff before accepting it.');
  for (const f of functions.filter(f=>f.privileged && f.signature.startsWith('public.'))) {
    if(f.signature==='public.retire_push_registration(uuid)'){
      assert(f.guest && f.body.includes('removal_receipt=receipt'));
    } else {
      assert(!f.guest,f.signature);
      if(f.member)assert.match(f.body,/auth\.uid\(\)/,f.signature);
    }
  }
  assert.deepEqual(await query(`select relname from pg_class where relnamespace='joyryde_private'::regnamespace
    and relkind='r' and (not relrowsecurity or has_table_privilege('anon',oid,'select,insert,update,delete')
    or has_table_privilege('authenticated',oid,'select,insert,update,delete'))`),[]);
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
  step='permission boundaries, legacy clients and offline awards';
  await me(0);
  await sql("grant usage on schema auth to authenticated; set role authenticated");
  step='safety receipts';
  const receipt = 'public.rider_safety_acceptances';
  const receiptInsert = (user, version = '2026-12-29.1') => query(
    `insert into ${receipt}(user_id, version) values($1, $2) returning *`, [user, version]);
  for (const action of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    const [permissions] = await query("select has_any_column_privilege('anon',$1,'SELECT,INSERT,UPDATE') cols,has_table_privilege('anon',$1,$2) tbl", [receipt,action]);
    assert.deepEqual(permissions,{cols:false,tbl:false});
  }
  await assert.rejects(receiptInsert(ids[1]), /row-level security/);
  await assert.rejects(receiptInsert(ids[0], 'unissued'), /check constraint/);
  await assert.rejects(sql(`insert into ${receipt} values(auth.uid(),'2026-12-29.1',now())`), /permission denied/);
  const [row] = await receiptInsert(ids[0]);
  assert.equal(row.user_id,ids[0]);
  assert.equal(row.version,'2026-12-29.1');
  assert.ok(row.accepted_at);
  await assert.rejects(receiptInsert(ids[0]), /duplicate key/);
  await assert.rejects(sql(`update ${receipt} set accepted_at=now()`), /permission denied/);
  await assert.rejects(sql(`delete from ${receipt}`), /permission denied/);
  await me(1);
  assert.deepEqual(await query(`select * from ${receipt}`),[]);
  await me(0);
  assert.deepEqual(await query(`select * from ${receipt}`),[row]);
  const [updatedTerms] = await receiptInsert(ids[0], '2026-12-29.2');
  assert.equal(updatedTerms.version, '2026-12-29.2');
  assert.deepEqual(await query(`select * from ${receipt} order by version`), [row, updatedTerms]);
  await assert.rejects(receiptInsert(ids[0], '2026-12-29.2'), /duplicate key/);
  await assert.rejects(receiptInsert(ids[1], '2026-12-29.2'), /row-level security/);
  step='permission boundaries, legacy clients and offline awards';
  const extras=(op,ids)=>call('rider_extras',op,{ids});
  assert.deepEqual(await extras('achievements',[0,0,17,32,34,77]),[0,17]);
  assert.deepEqual(await extras('award_status',[0]),{ids:[0,17],verified:[]});
  await sql("reset role");
  await sql(`insert into auth.users select ('00000000-0000-4000-b000-'||lpad(n::text,12,'0'))::uuid from generate_series(101,125)n;
    insert into joyryde_private.friendships(sender,recipient,accepted)
    select auth.uid(),id,true from auth.users where id::text like '00000000-0000-4000-b000-0000000001%'`);
  assert.deepEqual((await extras('award_status',[])).verified,[32,33,34]);
  await sql("delete from joyryde_private.friendships where sender=auth.uid()");
  assert.deepEqual(await extras('achievements',[0]),[0,17,32,33,34]);
  assert.deepEqual((await extras('award_status',[])).verified,[32,33,34]);
  await call('rider_extras','publish',{awards:[17,32,31]});
  assert.deepEqual((await call('rider_extras','profile')).verified,[32]);
  await sql("set role authenticated");
  await sql("select public.merge_road_backup('[]',(select jsonb_agg(x::text) from generate_series(1,161)x))");
  const page=async n=>(await query("select public.road_backup_page($1) p",[n]))[0].p;
  assert.equal((await page(0)).road_ids.length,160);
  assert.equal((await page(160)).more,false);
  await me(1);
  assert.equal(await page(0),null);
  await assert.rejects(call('rider_extras','profile',{id:ids[0]}),/Friends only/);
  await sql('reset role');
  const leaked=await query(`select proname from pg_proc where pronamespace='public'::regnamespace
    and prosecdef and has_function_privilege('anon',oid,'execute') and proname<>'retire_push_registration'`);
  assert.deepEqual(leaked,[]);
  await me(0);
  step = 'live badges follow visibility and photo moderation';
  const socialPins = (revisions = {}) => call('rider_social','pins',{map_badges:revisions});
  await sql(`
    insert into joyryde_private.friend_cards(user_id,display_name,rank_level,avatar_jpeg)
      values ('${ids[0]}','Test Rider',10,'/9j/AAAA');
    insert into joyryde_private.friendships(sender,recipient,accepted) values ('${ids[0]}','${ids[1]}',true);
    insert into joyryde_private.friend_locations(user_id,share_id,lon,lat,expires_at)
      values ('${ids[0]}',gen_random_uuid(),153,-27,now()+interval '1 minute')`);
  await me(2);
  assert.deepEqual(await socialPins(),[]);
  await me(1);
  const [pendingPhoto] = await socialPins();
  assert.equal(pendingPhoto.avatar_jpeg,null);
  assert.equal(pendingPhoto.avatar_revision,null);
  assert.equal(pendingPhoto.rank_level,10);
  await sql("update joyryde_private.friend_cards set avatar_status='approved' where user_id='"+ids[0]+"'");
  const [approved] = await socialPins();
  assert.equal(approved.display_name,'Test Rider');
  assert.equal(approved.avatar_jpeg,'/9j/AAAA');
  assert.ok(approved.avatar_revision);
  assert.equal((await socialPins({[ids[0]]:approved.avatar_revision}))[0].avatar_jpeg,null);
  assert.equal((await call('rider_social','pins'))[0].avatar_jpeg,undefined);
  await sql(`insert into joyryde_private.rider_blocks(blocker,blocked) values ('${ids[0]}','${ids[1]}')`);
  assert.deepEqual(await socialPins(),[]);
  await sql(`delete from joyryde_private.rider_blocks;
    delete from joyryde_private.friendships;
    delete from joyryde_private.friend_locations;
    insert into joyryde_private.shared_routes(sender,recipient,route,group_id)
      values ('${ids[0]}','${ids[1]}','{"name":"Expired group ride"}','${ids[2]}');
    insert into joyryde_private.live_group_rides(group_id,host,expires_at)
      values ('${ids[2]}','${ids[0]}',now()+interval '1 hour');
    insert into joyryde_private.live_group_members(group_id,rider,lon,lat,fix_at)
      values ('${ids[2]}','${ids[0]}',153,-27,now()),('${ids[2]}','${ids[1]}',153,-27,now())`);
  const legacy = await call('rider_live_group','sync',{group_id:ids[2],map_badges:{}});
  assert.equal(legacy.pins[0].avatar_jpeg,'/9j/AAAA');
  assert.equal(legacy.pins[0].rank_level,10);
  assert.equal(legacy.pins[0].display_name,null);
  await sql("delete from joyryde_private.shared_routes; delete from joyryde_private.live_group_rides; set role authenticated");
  await assert.rejects(query("select joyryde_private.map_badge($1,'{}',true)",[ids[0]]),/permission denied/);
  await sql('reset role');
  await me(0);
  const g = await room('create', { name: 'Sunday' });

  const members = async () => (await query('select public.rider_room_member_profiles($1) as profiles',[g]))[0].profiles;
  const previews = async () => (await query('select public.rider_room_avatar_previews() as rooms'))[0].rooms[g]?.members ?? [];
  step = 'non-member access';
  await me(2);
  await sql('set role authenticated');
  assert.deepEqual(await members(), []);
  assert.deepEqual(await previews(), []);
  await assert.rejects(query('select public.rider_room_chat($1)',[g]));
  await assert.rejects(room('dashboard',{room:g}));
  await assert.rejects(call('rider_extras','past',{room:g}));
  await sql('reset role');
  await me(0);
  step = 'live audience';
  const key = { room: g };
  const token = await room('plus:link', key);
  await me(1);
  await room('plus:joinLink', { token });
  step = 'accepted group members see rank but not private card fields';
  await query('insert into joyryde_private.friend_cards(user_id,display_name,rank_level,xp) values ($1,$2,11,11234)',[ids[2],'Invited rider']);
  await query('insert into joyryde_private.riding_room_members(room,rider) values ($1,$2)',[g,ids[2]]);
  await sql('set role authenticated');
  for (const read of [members, previews]) {
    const profiles = await read();
    const other = profiles.find(m => m.handle === 'rider0');
    assert.equal(other.self,false);
    assert.equal(other.rank_level,10);
    assert.equal(other.avatar_jpeg,'/9j/AAAA');
    assert.equal('xp' in other,false);
    assert.equal('display_name' in other,false);
    assert.equal(profiles.find(m => m.self).handle,'rider1');
    assert.equal(profiles.find(m => m.self).rank_level,null);
  }
  assert.equal((await members()).find(m => m.handle === 'rider2').rank_level,null);
  assert.equal((await previews()).some(m => m.handle === 'rider2'),false);
  await me(2);
  assert.deepEqual(await members(),[]);
  assert.deepEqual(await previews(),[]);
  await sql('reset role');
  await query('delete from joyryde_private.riding_room_members where rider=$1 and room=$2',[ids[2],g]);
  await query('delete from joyryde_private.friend_cards where user_id=$1',[ids[2]]);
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
  {
    step = 'group ownership and live ride handoff';
    await sql('set role authenticated');
    const team = {room: await room('create', {name:'Handoff'})};
    const card = async () => (await room('list')).find(r => r.id === team.room);
    assert.equal((await card()).owner, true);
    for (const i of [1, 2]) {
      await me(0);
      const token = await room('plus:link', team);
      await me(i);
      await room('plus:joinLink', {token});
      assert.equal((await card()).owner, false);
      await assert.rejects(room('leave', {...team, pending:true}));
    }
    await me(0);
    await room('plus:role', {...team, handle:'rider2', admin:true});
    const invite = await room('plus:link', team);
    const postRoute = async target => room('route', {
      ...target, revision:(await room('dashboard', target)).revision, reviewed:true, departure_at:'now',
      meetup:{point:a,label:'Handoff park'}, route:{name:'Carry on',waypoints:[a,b],lines:[[a,b]],originType:'fixed'},
    });
    await postRoute(team);
    const {revision,route} = await room('dashboard', team);
    const ride = {...team, revision};
    await room('depart', ride);
    const ridePin = () => room('sync', {...ride,phase:'riding',lon:a[0],lat:a[1]});
    await ridePin();
    await room('plus:contribute', {...ride,recording:'handoff',metres:410,roads:3});
    await me(2);
    await assert.rejects(room('disband', {...team, owner:true}));
    await assert.rejects(room('leave', {...team, owner:true}));
    assert.equal((await ridePin()).pins.length, 1);
    await me(0);
    assert.equal(await room('leave', {...team, owner:true}), true);
    assert.equal(await card(), undefined);
    await assert.rejects(room('dashboard', team));
    await assert.rejects(ridePin());
    await assert.rejects(room('disband', team));
    await assert.rejects(room('plus:joinLink', {token:invite}));
    await me(2);
    const current = await room('dashboard', team);
    assert.equal((await card()).owner, true);
    await assert.rejects(room('leave', {...team, owner:false}));
    assert.equal(current.prefs.admin, false);
    assert.ok(current.owner && current.host && current.started_at);
    assert.equal(current.revision, revision);
    assert.deepEqual(current.route, route);
    assert.deepEqual(await room('pins', ride), []);
    const people = (await room('plus:results', ride)).people;
    assert.ok(people.find(p => p.handle === 'rider0' && p.metres === 410 && p.ended));
    assert.ok(people.find(p => p.own && !p.ended));
    assert.equal(await room('leave', {...team, owner:true}), true);
    await me(1);
    assert.equal((await card()).owner, true);
    assert.equal(await room('close', ride), true);

    step = 'last owner exit and pending invitations';
    await sql('reset role');
    await query('insert into joyryde_private.riding_room_members(room,rider) values ($1,$2),($1,$3)',[team.room,ids[0],ids[2]]);
    await sql('set role authenticated');
    await me(2);
    assert.equal((await card()).accepted, false);
    await assert.rejects(room('disband', team));
    assert.equal(await room('leave', {...team, pending:true}), true);
    assert.equal(await card(), undefined);
    await me(1);
    await assert.rejects(room('leave', team));
    assert.equal(await room('leave', {...team, owner:true}), true);
    await me(0);
    assert.equal(await card(), undefined);

    step = 'owner-only disband removes this group and its shared records';
    const other = {room:await room('create', {name:'Disband'})};
    const firstLink = await room('plus:link', other);
    await me(2);
    await room('plus:joinLink', {token:firstLink});
    // A route organiser need not be the group owner. Leaving mustn't
    // strand the next ride with nobody able to launch it.
    await postRoute(other);
    const launch = {...other, revision:(await room('dashboard', other)).revision};
    assert.equal(await room('leave', other), true);
    await assert.rejects(room('dashboard', other));
    await me(0);
    assert.equal(await room('depart', launch), true);
    const token = await room('plus:link', other);
    await me(1);
    await room('plus:joinLink', {token});
    await room('sync', {...launch,phase:'riding',lon:b[0],lat:b[1]});
    await room('plus:send', {...other,body:'Hello',key:'scope'});
    await assert.rejects(room('disband', other));
    await me(0);
    assert.equal((await room('dashboard', other)).owner, true);
    assert.equal(await room('disband', other), true);
    await me(1);
    await assert.rejects(room('sync', launch));
    await assert.rejects(room('plus:thread', other));
    assert.deepEqual((await room('list')).map(r => r.id), [g]);
    await sql('reset role');
    for (const table of ['riding_rooms','riding_room_members','riding_room_messages','riding_room_attendance',
      'riding_room_pins','room_results','room_segments']) {
      const id = table === 'riding_rooms' ? 'id' : 'room';
      assert.deepEqual(await query(`select 1 from joyryde_private.${table} where ${id} in ($1,$2)`,[team.room,other.room]), [], table);
    }
    await me(0);
    step = 'live audience';
  }
  // Instant group plans use the server clock. A rider can go directly
  // from the dashboard to a live lobby without an RSVP or a friend pin.
  {
    const via = [153.015, -27.01];
    const original = await room('dashboard',key);
    await room('route', {
      room:g, revision:original.revision, reviewed:true, departure_at:'now',
      meetup:{point:a,label:'Test park',source:'search'},
      route:{name:'Group ride',waypoints:[a,via,b],lines:[[a,via],[via,b]],originType:'fixed'},
    });
    const posted = await room('dashboard',key);
    assert.deepEqual(posted.route.waypoints,[a,via,b]);
    assert(Number.isFinite(Date.parse(posted.departure_at)));
    assert(!posted.started_at);
    const active = {room:g,revision:posted.revision};
    await me(1);
    const arrival = await room('sync',{...active,lobby:true,phase:'arrived',near_meetup:true,lon:a[0],lat:a[1]});
    assert.equal(arrival.lobby.my_status,'arrived');
    assert.equal(arrival.visible,true);
    await me(0);
    assert.equal((await room('pins',active)).length,1);
    await room('depart',active);
    await me(1);
    const riding = await room('sync',{...active,lobby:true,phase:'riding',lon:via[0],lat:via[1]});
    assert.equal(riding.visible,true);
    assert.equal(riding.lobby.my_status,'riding');
    assert.equal((await room('sync',{...active,phase:'riding',private:true})).visible,false);
    await room('stop',active);
    await me(0);
    await room('close',active);
  }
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
    const upgraded = await room('sync',{...key,map_badges:{}});
    assert.equal(upgraded.pins.length,n);
    if (n) {
      assert.equal(upgraded.pins[0].rank_level,10);
      assert.equal(upgraded.pins[0].avatar_jpeg,'/9j/AAAA');
      assert.equal(upgraded.pins[0].display_name,null);
    }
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
  assert.equal((await members()).some(m => m.handle === 'rider0'),false);
  assert.equal((await previews()).some(m => m.handle === 'rider0'),false);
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
  assert.deepEqual(await query(`select * from ${receipt}`),[]);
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
    'PASS owner succession, disband, audience, withdrawal, late join, block, privacy, revision, content filtering, item review and account deletion',
  );
} catch (e) {
  console.error(step, e.message, e.detail, e.where);
  process.exitCode = 1;
} finally {
  await db.close();
}
