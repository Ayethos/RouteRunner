-- Retain the original plans privately for recovery. Invalidate cached revisions.
create table joyryde_private.unreviewed_ride_plans (
  id uuid primary key default gen_random_uuid(),
  room uuid references joyryde_private.riding_rooms(id) on delete cascade,
  invite uuid references joyryde_private.shared_routes(id) on delete cascade,
  owner_id uuid references auth.users(id) on delete cascade,
  route jsonb not null, meetup jsonb
);
alter table joyryde_private.unreviewed_ride_plans enable row level security;
revoke all on joyryde_private.unreviewed_ride_plans from public, anon, authenticated;
lock table joyryde_private.riding_rooms, joyryde_private.shared_routes in share row exclusive mode;
insert into joyryde_private.unreviewed_ride_plans(room,owner_id,route,meetup)
select id,organiser,ride,meetup from joyryde_private.riding_rooms where ride is not null;
update joyryde_private.riding_rooms set ride=null, meetup=null, revision=gen_random_uuid(), departure_at=null, organiser=null where ride is not null;
insert into joyryde_private.unreviewed_ride_plans(invite,owner_id,route,meetup)
select id,sender,route,meetup_spot from joyryde_private.shared_routes where group_id is not null;
update joyryde_private.shared_routes set route='{"name":"Expired group ride"}', meetup_spot=null,
  dismissed_at=coalesce(dismissed_at,now()) where group_id is not null;
alter table joyryde_private.shared_routes add constraint group_routes_require_review
  check (group_id is null or route='{"name":"Expired group ride"}'::jsonb);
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
  if action = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'accepted', m.accepted,
        'ride_name',case when m.accepted then left(r.ride->>'name',160) end,
        'departure_at',case when m.accepted then r.departure_at end) order by r.name)
      from joyryde_private.riding_room_members m join joyryde_private.riding_rooms r on r.id = m.room where m.rider = me), '[]');
  elsif action = 'create' then
    insert into joyryde_private.riding_rooms (name) values (trim(args->>'name')) returning id into room_id;
    insert into joyryde_private.riding_room_members values (room_id, me, true);
    return to_jsonb(room_id);
  elsif action = 'accept' then
    update joyryde_private.riding_room_members set accepted = true where room = room_id and rider = me;
    return to_jsonb(found);
  elsif action = 'leave' then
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
        revision=gen_random_uuid() where id=room_id;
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
        departure_at=departure, revision=gen_random_uuid() where id=room_id;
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
  elsif action = 'stop' then
    delete from joyryde_private.riding_room_pins where room = room_id and rider = me
      and (not (args ? 'revision') or revision=(args->>'revision')::uuid);
    update joyryde_private.riding_room_attendance set active_at=null where room=room_id and rider=me
      and revision=(args->>'revision')::uuid;
  elsif action = 'sync' then
    perform 1 from joyryde_private.riding_rooms where id=room_id and ride is not null
      and revision=(args->>'revision')::uuid for share;
    if not found then return jsonb_build_object('closed',true); end if;
    if args->>'phase' in ('en_route','riding') then
      insert into joyryde_private.riding_room_attendance(room,rider,revision,status,active_at)
        values(room_id,me,(args->>'revision')::uuid,args->>'phase',now())
        on conflict(room,rider) do update set status=excluded.status,revision=excluded.revision,active_at=now();
      if args->>'phase'='riding' and args ? 'lon' then
        insert into joyryde_private.riding_room_pins(room,rider,revision,lon,lat,moving)
          values(room_id,me,(args->>'revision')::uuid,(args->>'lon')::float8,(args->>'lat')::float8,(args->>'moving')::boolean)
          on conflict(room,rider) do update set revision=excluded.revision,lon=excluded.lon,lat=excluded.lat,
            moving=excluded.moving,updated_at=now();
      elsif args->>'private'='true' or args->>'phase'='en_route' then
        delete from joyryde_private.riding_room_pins where room=room_id and rider=me;
      end if;
    end if;
    return jsonb_build_object('pins',public.rider_rooms('pins',jsonb_build_object('room',room_id,'revision',args->>'revision')),
      'own_ttl',(select greatest(0,extract(epoch from p.updated_at + interval '12 seconds' - now()))
        from joyryde_private.riding_room_pins p where p.room=room_id and p.rider=me and p.revision=(args->>'revision')::uuid),
      'visible',exists(select 1 from joyryde_private.riding_room_pins p where p.room=room_id and p.rider=me
        and p.revision=(args->>'revision')::uuid and p.updated_at>now()-interval '12 seconds'));
  elsif action = 'pins' then
    if args ? 'lon' then raise exception 'Update JOYRYDE to share a group pin.'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('user_id',p.rider,'handle',h.handle,'lon',p.lon,'lat',p.lat,'moving',p.moving,'ttl',extract(epoch from p.updated_at+interval '12 seconds'-now())))
      from joyryde_private.riding_room_pins p join public.rider_handles h on h.user_id = p.rider
      where p.room=room_id and p.revision=(args->>'revision')::uuid and p.rider<>me and p.updated_at>now()-interval '12 seconds'
      and not exists(select 1 from joyryde_private.rider_blocks b where
        (b.blocker=me and b.blocked=p.rider) or (b.blocker=p.rider and b.blocked=me))), '[]');
  elsif action in ('read','dashboard') then
    return (select jsonb_build_object('name', r.name, 'route',case when action='read' or args->>'known_revision' is distinct from r.revision::text then r.ride end,
      'unchanged',action='dashboard' and args->>'known_revision'=r.revision::text,'revision',r.revision,
      'meetup',r.meetup,'departure_at',r.departure_at,
      'can_edit',r.organiser is null or r.organiser=me or not exists(select 1 from joyryde_private.riding_room_members m
        where m.room=r.id and m.rider=r.organiser and m.accepted),
      'my_status',(select a.status from joyryde_private.riding_room_attendance a
        where a.room=r.id and a.rider=me and a.revision=r.revision),
      'attendance',coalesce((select jsonb_agg(jsonb_build_object('handle',h.handle,'status',a.status,'self',a.rider=me,'ttl', greatest(0,extract(epoch from a.active_at + interval '12 seconds' - now())), 'active',coalesce(a.active_at>now()-interval '12 seconds',false)))
        from joyryde_private.riding_room_attendance a join public.rider_handles h on h.user_id=a.rider
        where a.room=r.id and a.revision=r.revision and not exists(select 1 from joyryde_private.rider_blocks b where
          (b.blocker=me and b.blocked=a.rider) or (b.blocker=a.rider and b.blocked=me))), '[]'),
      'members',coalesce((select jsonb_agg(jsonb_build_object('handle',h.handle,'accepted',m.accepted))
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
