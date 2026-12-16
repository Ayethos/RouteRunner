alter table joyryde_private.riding_rooms
  add column owner_id uuid references auth.users on delete set null,
  add column description text not null default '' check(length(description)<=240),
  add column picture text, add column pinned bigint references joyryde_private.riding_room_messages on delete set null,
  add column invite uuid unique, add column expires timestamptz;
alter table joyryde_private.riding_room_members
  add column admin boolean not null default false, add column muted boolean not null default false,
  add column archived boolean not null default false, add column typing_until timestamptz,
  add column vote uuid references auth.users on delete set null;
alter table joyryde_private.riding_room_messages
  add column reply bigint references joyryde_private.riding_room_messages on delete set null,
  add column photo text, add column trip uuid;
alter table joyryde_private.riding_room_pins add column bearing real check(bearing>=0 and bearing<360);
alter table joyryde_private.riding_room_attendance add column gps text;
-- Only unambiguous existing owners. Multi-member rooms elect by consensus.
update joyryde_private.riding_rooms r set owner_id=(
  select min(m.rider::text)::uuid from joyryde_private.riding_room_members m
  where m.room=r.id and m.accepted having count(*)=1);
create table joyryde_private.room_reactions(
  message bigint references joyryde_private.riding_room_messages on delete cascade,
  rider uuid references auth.users on delete cascade, emoji text not null,
  primary key(message,rider));
create table joyryde_private.room_results(
  room uuid references joyryde_private.riding_rooms on delete cascade, revision uuid, rider uuid references auth.users on delete cascade,
  started timestamptz not null default now(), ended timestamptz, metres integer check(metres between 0 and 20000000),
  roads integer check(roads between 0 and 1000000), primary key(room,revision,rider));
alter table joyryde_private.room_reactions enable row level security;
alter table joyryde_private.room_results enable row level security;
revoke all on joyryde_private.room_reactions,joyryde_private.room_results from public,anon,authenticated;

create function joyryde_private.visible_rider(other_id uuid) returns boolean language sql stable set search_path='' as $$
 select not exists(select 1 from joyryde_private.rider_blocks b where
 (b.blocker=auth.uid() and b.blocked=other_id) or (b.blocker=other_id and b.blocked=auth.uid()))
$$;
revoke all on function joyryde_private.visible_rider(uuid) from public,anon,authenticated;

create function joyryde_private.room_tools(op text, a jsonb) returns jsonb
language plpgsql set search_path=joyryde_private,pg_temp as $$
declare
  uid_ uuid:=auth.uid(); rid uuid:=(a->>'room')::uuid; rev uuid:=(a->>'revision')::uuid;
  mid bigint:=(a->>'message')::bigint; target uuid; boss boolean; manager boolean;
  g riding_rooms%rowtype; mine riding_room_members%rowtype;
  pic text:=a->>'photo'; res jsonb; reaction text:=a->>'emoji'; token uuid;
begin
  if uid_ is null then raise exception 'Sign in first'; end if;
  if op='joinLink' then
    select * into g from riding_rooms where invite=(a->>'token')::uuid and expires>now() for update;
    if not found or exists(select 1 from riding_room_members m where m.room=g.id and m.accepted and not visible_rider(m.rider))
      then raise exception 'Invitation unavailable'; end if;
    if exists(select 1 from riding_room_members where room=g.id and rider=uid_ and accepted) then raise exception 'Already a member'; end if;
    insert into riding_room_members(room,rider,accepted) values(g.id,uid_,true)
      on conflict(room,rider) do update set accepted=true;
    update riding_rooms set invite=null,expires=null where id=g.id;
    return jsonb_build_object('id',g.id,'name',g.name);
  end if;
  if op in ('manage','picture','transfer','role','remove','vote','link','pin') then
    select * into g from riding_rooms where id=rid for update;
  else select * into g from riding_rooms where id=rid; end if;
  select * into mine from riding_room_members where room=rid and rider=uid_ and accepted;
  if not found then raise exception 'Group membership required'; end if;
  boss:=coalesce(g.owner_id=uid_,false); manager:=boss or mine.admin;
  if op in ('manage','picture','remove','link','pin') and not manager then raise exception 'Admin required'; end if;
  if op in ('role','transfer') and not boss then raise exception 'Owner required'; end if;
  if pic is not null and (length(pic)>220000 or pic !~ '^/9j/[a-zA-Z0-9+/]+=*$') then raise exception 'Choose a smaller JPEG'; end if;
  if mid is not null and not exists(select 1 from riding_room_messages m where m.room=rid and m.id=mid and visible_rider(m.sender))
    then raise exception 'Message unavailable'; end if;
  if op='manage' then
    update riding_rooms set description=trim(a->>'description') where id=rid;
  elsif op='picture' then
    if length(pic)>48000 then raise exception 'Choose a smaller picture'; end if;
    update riding_rooms set picture=pic where id=rid;
  elsif op='link' then
    token:=gen_random_uuid(); update riding_rooms set invite=token,expires=now()+interval '24 hours' where id=rid;
    return to_jsonb(token);
  elsif op in ('remove','role','transfer','vote') then
    select m.rider into target from riding_room_members m join public.rider_handles h on h.user_id=m.rider
      where m.room=rid and h.handle=a->>'handle' and (m.accepted or op='remove') and visible_rider(m.rider);
    if target is null or (target=uid_ and op<>'vote') or target=g.owner_id then raise exception 'Invalid member'; end if;
    if op='remove' then
      if not boss and exists(select 1 from riding_room_members where room=rid and rider=target and admin) then raise exception 'Owner required'; end if;
      delete from riding_room_members where room=rid and rider=target;
      update riding_rooms set invite=null,expires=null where id=rid;
    elsif op='role' then
      update riding_room_members set admin=(a->>'admin')::boolean where room=rid and rider=target;
      update riding_rooms set invite=null,expires=null where id=rid;
    else
      if op='vote' then
        if g.owner_id is not null then raise exception 'Owner already selected'; end if;
        update riding_room_members set vote=target where room=rid and rider=uid_;
        if exists(select 1 from riding_room_members where room=rid and accepted and vote is distinct from target) then return '"pending"'; end if;
      end if;
      update riding_rooms set owner_id=target,invite=null,expires=null where id=rid;
      update riding_room_members set vote=null,admin=case when rider in (target,uid_) then false else admin end where room=rid;
    end if;
  elsif op='prefs' then
    update riding_room_members set archived=coalesce((a->>'archived')::boolean,archived),
      muted=coalesce((a->>'muted')::boolean,muted) where room=rid and rider=uid_;
  elsif op='typing' then
    update riding_room_members set typing_until=now()+interval '5 seconds' where room=rid and rider=uid_;
  elsif op='pin' then
    update riding_rooms set pinned=mid where id=rid;
  elsif op='react' then
    if reaction is null then delete from room_reactions where message=mid and rider=uid_;
    elsif reaction in ('👍','❤️','😂','🔥','🏍️') then
      insert into room_reactions values(mid,uid_,reaction) on conflict(message,rider) do update set emoji=excluded.emoji;
    else raise exception 'Invalid reaction'; end if;
  elsif op='send' then
    if a->>'body' is null then raise exception 'Message required'; end if;
    res:=public.rider_room_chat(rid,a->>'body',a->>'key');
    update riding_room_messages set reply=mid, photo=pic, trip=case when pic is not null and
      exists(select 1 from room_results where room=rid and revision=rev and rider=uid_) then rev end
      where id=(res->>'id')::bigint and sender=uid_ and room=rid and sent_at=now();
    update riding_room_members set typing_until=null where room=rid and rider=uid_;
    return res||jsonb_build_object('has_photo',pic is not null);
  elsif op='photo' then
    return (select to_jsonb(photo) from riding_room_messages where id=mid and room=rid);
  elsif op='thread' then
    return jsonb_build_object('read',mine.last_read_message,'manager',manager,
    'typing',coalesce((select jsonb_agg(h.handle) from riding_room_members t join public.rider_handles h on h.user_id=t.rider
      where t.room=rid and t.accepted and t.rider<>uid_ and t.typing_until>now() and visible_rider(t.rider)),'[]'),
    'pin',(select jsonb_build_object('id',p.id,'body',p.body) from riding_room_messages p where p.room=rid and p.id=g.pinned and visible_rider(p.sender)),
    'rows',coalesce((select jsonb_agg(j||jsonb_build_object('has_photo',m.photo is not null,
      'quote',case when visible_rider(q.sender) then left(q.body,120) end,
      'reactions',coalesce((select jsonb_agg(jsonb_build_object('emoji',e.emoji,'mine',e.rider=uid_)) from room_reactions e
        where e.message=m.id and visible_rider(e.rider)),'[]')) order by m.id)
      from jsonb_array_elements(public.rider_room_chat(rid)) j join riding_room_messages m on m.id=(j->>'id')::bigint and m.room=rid
      left join riding_room_messages q on q.id=m.reply and q.room=rid),'[]'));
  elsif op='contribute' then
    update room_results set metres=(a->>'metres')::integer,roads=(a->>'roads')::integer,ended=coalesce(ended,now())
      where room=rid and revision=rev and rider=uid_;
    if not found then raise exception 'No recorded group session'; end if;
  elsif op='results' then
    if rev is null then select revision into rev from room_results where room=rid and visible_rider(rider) order by started desc limit 1; end if;
    return jsonb_build_object('revision',rev,'people',coalesce((select jsonb_agg(jsonb_build_object(
      'handle',h.handle,'metres',rr.metres,'roads',rr.roads,'started',rr.started,'ended',rr.ended,'own',rr.rider=uid_))
      from room_results rr join public.rider_handles h on h.user_id=rr.rider where rr.room=rid and rr.revision=rev and visible_rider(rr.rider)),'[]'),
      'photos',coalesce((select jsonb_agg(m.id) from riding_room_messages m where m.room=rid and m.trip=rev and m.photo is not null and visible_rider(m.sender)),'[]'));
  else raise exception 'Unknown group operation'; end if;
  return 'true';
end; $$;
revoke all on function joyryde_private.room_tools(text,jsonb) from public,anon,authenticated;
create or replace function public.rider_rooms(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  room_id uuid := (args->>'room')::uuid;
  other uuid;
  reported_message record;
  plan joyryde_private.riding_rooms%rowtype;
  meetup_value jsonb;
  departure timestamptz;
  changed text;
begin
  if me is null or not exists(select 1 from public.rider_handles where user_id = me) then
    raise exception 'A rider profile is required';
  end if;
  if left(action,5)='plus:' then return joyryde_private.room_tools(substr(action,6),args); end if;
  if action = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'accepted', m.accepted,'archived',m.archived,'muted',m.muted,'picture',case when m.accepted then r.picture end,
        'ride_name',case when m.accepted then left(r.ride->>'name',160) end,
        'departure_at',case when m.accepted then r.departure_at end) order by r.name)
      from joyryde_private.riding_room_members m join joyryde_private.riding_rooms r on r.id = m.room where m.rider = me), '[]');
  elsif action = 'create' then
    insert into joyryde_private.riding_rooms (name,owner_id) values (trim(args->>'name'),me) returning id into room_id;
    insert into joyryde_private.riding_room_members values (room_id, me, true);
    return to_jsonb(room_id);
  elsif action = 'accept' then
    update joyryde_private.riding_room_members set accepted = true where room = room_id and rider = me;
    return to_jsonb(found);
  elsif action = 'leave' then
    select * into plan from joyryde_private.riding_rooms where id=room_id for update;
    if plan.owner_id=me then
      if exists(select 1 from joyryde_private.riding_room_members where room=room_id and accepted and rider<>me) then
        raise exception 'Transfer ownership in Members before leaving'; end if;
      update joyryde_private.riding_rooms set owner_id=null,invite=null,expires=null where id=room_id;
    end if;
    delete from joyryde_private.riding_room_members where room = room_id and rider = me;
    return 'true';
  end if;
  if not exists(select 1 from joyryde_private.riding_room_members where room = room_id and rider = me and accepted) then
    raise exception 'Group membership required';
  end if;
  if action = 'invite' then
    other := (args->>'rider')::uuid;
    if not exists(select 1 from joyryde_private.friendships f where f.accepted and
      ((f.sender = me and f.recipient = other) or (f.sender = other and f.recipient = me)))
      or exists(select 1 from joyryde_private.rider_blocks b where
      (b.blocker = me and b.blocked = other) or (b.blocker = other and b.blocked = me)) then
      raise exception 'Only accepted friends can be invited';
    end if;
    insert into joyryde_private.riding_room_members values (room_id, other, false) on conflict do nothing;
  elsif action in ('route','plan','status','close','withdraw') then
    select * into plan from joyryde_private.riding_rooms where id = room_id for update;
    if args ? 'revision' and plan.revision is distinct from (args->>'revision')::uuid then
      raise exception 'The ride changed. Review the latest plan.';
    end if;
    if action = 'withdraw' then
      delete from joyryde_private.riding_room_attendance where room=room_id and rider=me;
      delete from joyryde_private.riding_room_pins where room=room_id and rider=me;
      return 'true';
    end if;
    if action = 'status' then
      if plan.ride is null or plan.revision is distinct from (args->>'revision')::uuid
        or coalesce(args->>'status','') not in ('going','en_route','arrived','riding') then
        raise exception 'This ride plan has changed. Open it again.';
      end if;
      insert into joyryde_private.riding_room_attendance (room,rider,revision,status)
        values (room_id,me,plan.revision,args->>'status')
        on conflict (room,rider) do update set revision=excluded.revision,status=excluded.status,active_at=null;
      return 'true';
    end if;
    if plan.organiser is not null and plan.organiser <> me and exists (
      select 1 from joyryde_private.riding_room_members m where m.room=room_id and m.rider=plan.organiser and m.accepted
    ) then raise exception 'Only the ride organiser can change this plan'; end if;
    if action = 'close' then
      if plan.revision is distinct from (args->>'revision')::uuid then raise exception 'Ride changed'; end if;
      update joyryde_private.riding_rooms set ride=null, organiser=null, departure_at=null, meetup=null,
        started_at=null, revision=gen_random_uuid() where id=room_id;
      changed := 'Closed the group ride';
    else
      if action <> 'route' or (args->>'reviewed') is distinct from 'true'
        or args#>>'{route,originType}' is distinct from 'fixed'
        or jsonb_typeof(args#>'{meetup,point}') is distinct from 'array'
        or args#>'{route,waypoints,0}' is distinct from args#>'{meetup,point}'
        or jsonb_typeof(args#>'{route,lines,0,0}') is distinct from 'array'
        or jsonb_array_length(args#>'{route,waypoints}') < 2 then
        raise exception 'Update JOYRYDE and review the route from the meetup before sharing.';
      end if;
      if (action='plan' and plan.ride is null) or plan.revision is distinct from (args->>'revision')::uuid then
        raise exception 'This ride plan has changed. Open it again.';
      end if;
      departure := (args->>'departure_at')::timestamptz;
      if departure is null or departure < now()-interval '1 minute' then raise exception 'Choose a future departure'; end if;
      meetup_value := nullif(args->'meetup','null'::jsonb);
      if meetup_value is not null and (
        jsonb_typeof(meetup_value->'point') is distinct from 'array'
        or jsonb_array_length(meetup_value->'point') <> 2
        or not coalesce((meetup_value->'point'->>0)::double precision between -180 and 180, false)
        or not coalesce((meetup_value->'point'->>1)::double precision between -90 and 90, false)
        or coalesce(char_length(meetup_value->>'label'),0) not between 1 and 160
      ) then raise exception 'Choose a valid meetup'; end if;
      if action='route' and (jsonb_typeof(args->'route') is distinct from 'object'
        or octet_length((args->'route')::text)>480000) then raise exception 'Invalid route'; end if;
      update joyryde_private.riding_rooms set organiser=me, meetup=meetup_value,
        ride=case when action='route' then args->'route' else ride end,
        departure_at=departure, started_at=null, revision=gen_random_uuid() where id=room_id;
      changed := 'Updated the meetup or departure time for ' || left(coalesce(plan.ride->>'name','the group ride'),160);
    end if;
    if action='route' then
      changed := 'Posted a group ride: ' || left(coalesce(args->'route'->>'name','Route'),160);
    end if;
    delete from joyryde_private.riding_room_pins where room = room_id;
    delete from joyryde_private.riding_room_attendance where room = room_id;
    if action='route' and args ? 'departure_at' then
      insert into joyryde_private.riding_room_attendance(room,rider,revision,status)
        select room_id,me,r.revision,'going' from joyryde_private.riding_rooms r where r.id=room_id;
    end if;
    insert into joyryde_private.riding_room_messages(room,sender,body) values(room_id,me,changed);
  elsif action = 'message' then
    if (select count(*) from joyryde_private.riding_room_messages m
        where m.room = room_id and m.sender = me and m.sent_at > now() - interval '1 minute') >= 30 then
      raise exception 'Wait a moment before sending more messages';
    end if;
    insert into joyryde_private.riding_room_messages (room, sender, body) values (room_id, me, trim(args->>'body'));
  elsif action = 'report' then
    select m.sender, m.body, h.handle into reported_message
      from joyryde_private.riding_room_messages m join public.rider_handles h on h.user_id = m.sender
      where m.room = room_id and m.id = (args->>'id')::bigint and m.sender <> me;
    if not found then raise exception 'This message is unavailable'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 2));
    if (select count(*) from joyryde_private.rider_reports where reporter = me
        and created_at > now() - interval '24 hours') >= 10 then
      raise exception 'You have reached the report limit for today';
    end if;
    insert into joyryde_private.rider_reports (reporter, reported, reported_handle, reason, details)
      values (me, reported_message.sender, reported_message.handle, 'other',
        left('Group chat message #' || (args->>'id') || ': ' || reported_message.body, 500));
  elsif action = 'depart' then
    select * into plan from joyryde_private.riding_rooms where id=room_id for update;
    if plan.ride is null or plan.revision is distinct from (args->>'revision')::uuid then
      raise exception 'This ride has changed.';
    end if;
    if plan.organiser is distinct from me then raise exception 'Only the organiser can start the group'; end if;
    if plan.started_at is null then
      update joyryde_private.riding_rooms set started_at=clock_timestamp() where id=room_id;
      insert into joyryde_private.riding_room_messages(room,sender,body,departure_notice)
        values(room_id,me,'The group is departing. Open Ride to join or catch up.',true);
    end if;
    return 'true';
  elsif action = 'stop' then
    update joyryde_private.room_results set ended=coalesce(ended,now()) where room=room_id and rider=me and revision=(args->>'revision')::uuid;
    delete from joyryde_private.riding_room_pins where room = room_id and rider = me
      and (not (args ? 'revision') or revision=(args->>'revision')::uuid);
    update joyryde_private.riding_room_attendance set active_at=null where room=room_id and rider=me
      and revision=(args->>'revision')::uuid;
  elsif action = 'sync' then
    select * into plan from joyryde_private.riding_rooms where id=room_id and ride is not null
      and revision=(args->>'revision')::uuid for share;
    if not found then return jsonb_build_object('closed',true); end if;
    if args->>'phase' in ('en_route','arrived','riding') then
      insert into joyryde_private.riding_room_attendance(room,rider,revision,status,active_at,eta_minutes)
        values(room_id,me,(args->>'revision')::uuid,args->>'phase',now(),
          case when args->>'phase'='en_route' and (args->>'eta')::integer between 1 and 1440 then (args->>'eta')::integer end)
        on conflict(room,rider) do update set status=excluded.status,revision=excluded.revision,active_at=now(),eta_minutes=excluded.eta_minutes;
      if args->>'phase'='riding' then
        insert into joyryde_private.room_results(room,rider,revision) values(room_id,me,plan.revision)
        on conflict(room,revision,rider) do update set ended=null where joyryde_private.room_results.ended is not null;
      end if;
      update joyryde_private.riding_room_attendance set gps=case when args->>'private'='true' then 'hidden'
        when args->>'gps'='lost' then 'lost' else 'ok' end where room=room_id and rider=me;
      if args ? 'lon' and args->>'private' is distinct from 'true' and
        (args->>'phase'='riding' or (args->>'near_meetup'='true' and
          2*6371000*asin(sqrt(
            power(sin(radians((args->>'lat')::float8-(plan.meetup#>>'{point,1}')::float8)/2),2)
            + cos(radians((args->>'lat')::float8))*cos(radians((plan.meetup#>>'{point,1}')::float8))
            *power(sin(radians((args->>'lon')::float8-(plan.meetup#>>'{point,0}')::float8)/2),2)
          )) <= 500)) then
        insert into joyryde_private.riding_room_pins(room,rider,revision,lon,lat,moving,bearing)
          values(room_id,me,(args->>'revision')::uuid,(args->>'lon')::float8,(args->>'lat')::float8,(args->>'moving')::boolean,(args->>'bearing')::real)
          on conflict(room,rider) do update set revision=excluded.revision,lon=excluded.lon,lat=excluded.lat,
            moving=excluded.moving,bearing=excluded.bearing,updated_at=now();
      elsif args->>'private'='true' or args->>'gps'='lost' or (args->>'phase'<>'riding' and args->>'near_meetup' is distinct from 'true') then
        delete from joyryde_private.riding_room_pins where room=room_id and rider=me;
      end if;
    end if;
    return jsonb_build_object('lobby',case when args->>'lobby'='true' then
      public.rider_rooms('dashboard',jsonb_build_object('room',room_id,'known_revision',plan.revision)) - 'members' end,
      'pins',public.rider_rooms('pins',jsonb_build_object('room',room_id,'revision',args->>'revision')),
      'own_ttl',(select greatest(0,extract(epoch from p.updated_at + interval '12 seconds' - now()))
        from joyryde_private.riding_room_pins p where p.room=room_id and p.rider=me and p.revision=(args->>'revision')::uuid),
      'visible',exists(select 1 from joyryde_private.riding_room_pins p where p.room=room_id and p.rider=me
        and p.revision=(args->>'revision')::uuid and p.updated_at>now()-interval '12 seconds'));
  elsif action = 'pins' then
    if args ? 'lon' then raise exception 'Update JOYRYDE to share a group pin.'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('user_id',p.rider,'handle',h.handle,'lon',p.lon,'lat',p.lat,'moving',p.moving,'bearing',p.bearing,'ttl',extract(epoch from p.updated_at+interval '12 seconds'-now())))
      from joyryde_private.riding_room_pins p join public.rider_handles h on h.user_id = p.rider
      where p.room=room_id and p.revision=(args->>'revision')::uuid and p.rider<>me and p.updated_at>now()-interval '12 seconds'
      and not exists(select 1 from joyryde_private.rider_blocks b where
        (b.blocker=me and b.blocked=p.rider) or (b.blocker=p.rider and b.blocked=me))), '[]');
  elsif action in ('read','dashboard') then
    return (select jsonb_build_object('name', r.name,'description',r.description,
      'unowned',r.owner_id is null,'owner',coalesce(r.owner_id=me,false),
      'prefs',(select jsonb_build_object('admin',m.admin,'muted',m.muted,'archived',m.archived) from joyryde_private.riding_room_members m where m.room=r.id and m.rider=me),
      'route',case when action='read' or args->>'known_revision' is distinct from r.revision::text then r.ride end,
      'unchanged',action='dashboard' and args->>'known_revision'=r.revision::text,'revision',r.revision,
      'started_at',r.started_at,'host',r.organiser=me,'meetup',r.meetup,'departure_at',r.departure_at,
      'can_edit',r.organiser is null or r.organiser=me or not exists(select 1 from joyryde_private.riding_room_members m
        where m.room=r.id and m.rider=r.organiser and m.accepted),
      'my_status',(select a.status from joyryde_private.riding_room_attendance a
        where a.room=r.id and a.rider=me and a.revision=r.revision),
      'attendance',coalesce((select jsonb_agg(jsonb_build_object('handle',h.handle,'status',a.status,'gps',a.gps,'eta',case when a.status='en_route' and a.active_at>now()-interval '12 seconds' then a.eta_minutes end,'self',a.rider=me,'ttl', greatest(0,extract(epoch from a.active_at + interval '12 seconds' - now())), 'active',coalesce(a.active_at>now()-interval '12 seconds',false)))
        from joyryde_private.riding_room_attendance a join public.rider_handles h on h.user_id=a.rider
        where a.room=r.id and a.revision=r.revision and not exists(select 1 from joyryde_private.rider_blocks b where
          (b.blocker=me and b.blocked=a.rider) or (b.blocker=a.rider and b.blocked=me))), '[]'),
      'members',coalesce((select jsonb_agg(jsonb_build_object('handle',h.handle,'accepted',m.accepted,'owner',m.rider=r.owner_id,'admin',m.admin,'self',m.rider=me))
        from joyryde_private.riding_room_members m join public.rider_handles h on h.user_id=m.rider where m.room=room_id and not exists(select 1 from joyryde_private.rider_blocks b where
          (b.blocker=me and b.blocked=m.rider) or (b.blocker=m.rider and b.blocked=me))),'[]'),
      'messages',case when action='dashboard' then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from
        (select m.id, m.body, m.sent_at, m.sender, m.sender=me as own, h.handle from joyryde_private.riding_room_messages m
          left join public.rider_handles h on h.user_id=m.sender where m.room=room_id
          and not exists(select 1 from joyryde_private.rider_blocks b where
            (b.blocker=me and b.blocked=m.sender) or (b.blocker=m.sender and b.blocked=me))
          order by m.id desc limit 50) t),'[]') end)
      from joyryde_private.riding_rooms r where r.id=room_id);
  else
    raise exception 'Unknown group action';
  end if;
  return 'true';
end;
$$;
revoke all on function public.rider_rooms(text,jsonb) from public, anon;
grant execute on function public.rider_rooms(text,jsonb) to authenticated;

create or replace function joyryde_private.notify_room_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare payload jsonb;
begin
  for payload in
    select jsonb_agg(jsonb_build_object(
      'to', tokens.token, 'title', 'JOYRYDE', 'body', case when new.departure_notice then 'Your group is departing. Open Ride to join or catch up.' else 'New message in a riding group.' end,
      'sound', 'default', 'channelId', 'group-messages', 'ttl', 86400,
      'data', jsonb_build_object('kind', 'roomMessage', 'roomId', new.room)
    ))
    from (
      select t.token, (row_number() over (order by t.token) - 1) / 100 as batch
      from joyryde_private.riding_room_members m
      cross join lateral (
        select p.token from joyryde_private.route_push_tokens p
        where p.user_id = m.rider and p.registered_at > now() - interval '90 days'
        order by p.registered_at desc limit 5
      ) t
      where m.room = new.room and m.accepted and not m.muted and not m.archived and m.rider <> new.sender
        and not exists (select 1 from joyryde_private.rider_blocks b
          where (b.blocker = m.rider and b.blocked = new.sender)
             or (b.blocker = new.sender and b.blocked = m.rider))
    ) tokens group by tokens.batch
  loop
    perform net.http_post(url := 'https://exp.host/--/api/v2/push/send',
      body := payload, timeout_milliseconds := 5000);
  end loop;
  return new;
exception when others then
  raise warning 'Group message push could not be queued';
  return new;
end;
$$;
revoke all on function joyryde_private.notify_room_message() from public, anon, authenticated;

create or replace function public.rider_room_unread(room_id uuid default null,through_message bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$

declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in to use group chat'; end if;
  if room_id is not null and through_message is not null then
    update joyryde_private.riding_room_members m
      set last_read_message = greatest(m.last_read_message, through_message)
      where m.room = room_id and m.rider = me and m.accepted
      and exists (select 1 from joyryde_private.riding_room_messages msg
        where msg.room = room_id and msg.id = through_message);
  end if;
  return coalesce((select jsonb_object_agg(m.room, counts.unread)
    from joyryde_private.riding_room_members m
    cross join lateral (
      select count(*) as unread from joyryde_private.riding_room_messages msg
      where msg.room = m.room and msg.id > m.last_read_message and msg.sender <> me
      and not exists (select 1 from joyryde_private.rider_blocks b where
        (b.blocker = me and b.blocked = msg.sender) or (b.blocker = msg.sender and b.blocked = me))
    ) counts where m.rider = me and m.accepted and not m.archived and counts.unread > 0), '{}'::jsonb);
end;

$$;

