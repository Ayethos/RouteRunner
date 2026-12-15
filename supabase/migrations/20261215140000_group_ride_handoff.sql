alter table joyryde_private.riding_rooms
  add column organiser uuid references auth.users on delete set null,
  add column meetup jsonb,
  add column departure_at timestamptz;

create table joyryde_private.riding_room_attendance (
  room uuid,
  rider uuid,
  revision uuid not null,
  status text not null check (status in ('going','en_route','arrived','riding')),
  primary key (room,rider),
  foreign key (room,rider) references joyryde_private.riding_room_members on delete cascade
);
alter table joyryde_private.riding_room_attendance enable row level security;
revoke all on joyryde_private.riding_room_attendance from public, anon, authenticated;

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
    return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'accepted', m.accepted) order by r.name)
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
  elsif action in ('route','plan','status') then
    select * into plan from joyryde_private.riding_rooms where id = room_id for update;
    if action = 'status' then
      if plan.ride is null or plan.revision is distinct from (args->>'revision')::uuid
        or coalesce(args->>'status','') not in ('going','en_route','arrived','riding') then
        raise exception 'This ride plan has changed. Open it again.';
      end if;
      insert into joyryde_private.riding_room_attendance (room,rider,revision,status)
        values (room_id,me,plan.revision,args->>'status')
        on conflict (room,rider) do update set revision=excluded.revision,status=excluded.status;
      return 'true';
    end if;
    if plan.organiser is not null and plan.organiser <> me and exists (
      select 1 from joyryde_private.riding_room_members m where m.room=room_id and m.rider=plan.organiser and m.accepted
    ) then raise exception 'Only the ride organiser can change this plan'; end if;
    if action = 'route' then
    if jsonb_typeof(args->'route') is distinct from 'object' or octet_length((args->'route')::text) > 480000 then
      raise exception 'Invalid route';
    end if;
      update joyryde_private.riding_rooms set ride=args->'route', revision=gen_random_uuid(),
        organiser=me, meetup=null, departure_at=now()+interval '1 hour' where id=room_id;
      changed := 'Posted a group ride: ' || left(coalesce(args->'route'->>'name','Route'),160);
    else
      if plan.ride is null or plan.revision is distinct from (args->>'revision')::uuid then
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
      update joyryde_private.riding_rooms set organiser=me, meetup=meetup_value,
        departure_at=departure, revision=gen_random_uuid() where id=room_id;
      changed := 'Updated the meetup or departure time for ' || left(coalesce(plan.ride->>'name','the group ride'),160);
    end if;
    delete from joyryde_private.riding_room_pins where room = room_id;
    delete from joyryde_private.riding_room_attendance where room = room_id;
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
    delete from joyryde_private.riding_room_pins where room = room_id and rider = me;
  elsif action = 'pins' then
    if args ? 'lon' then
      perform 1 from joyryde_private.riding_rooms
        where id = room_id and revision = (args->>'revision')::uuid and ride is not null for share;
      if not found then return '[]'; end if;
      insert into joyryde_private.riding_room_pins (room,rider,lon,lat,revision)
        values (room_id,me,(args->>'lon')::double precision,(args->>'lat')::double precision,(args->>'revision')::uuid)
        on conflict (room,rider) do update set lon=excluded.lon, lat=excluded.lat, revision=excluded.revision, updated_at=now();
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('user_id',p.rider,'handle',h.handle,'lon',p.lon,'lat',p.lat))
      from joyryde_private.riding_room_pins p join public.rider_handles h on h.user_id = p.rider
      where p.room=room_id and p.revision=(args->>'revision')::uuid and p.rider<>me and p.updated_at>now()-interval '12 seconds'
      and not exists(select 1 from joyryde_private.rider_blocks b where
        (b.blocker=me and b.blocked=p.rider) or (b.blocker=p.rider and b.blocked=me))), '[]');
  elsif action = 'read' then
    return (select jsonb_build_object('name', r.name, 'route',r.ride,'revision',r.revision,
      'meetup',r.meetup,'departure_at',r.departure_at,
      'can_edit',r.organiser is null or r.organiser=me or not exists(select 1 from joyryde_private.riding_room_members m
        where m.room=r.id and m.rider=r.organiser and m.accepted),
      'my_status',(select a.status from joyryde_private.riding_room_attendance a
        where a.room=r.id and a.rider=me and a.revision=r.revision),
      'attendance',coalesce((select jsonb_agg(jsonb_build_object('handle',h.handle,'status',a.status))
        from joyryde_private.riding_room_attendance a join public.rider_handles h on h.user_id=a.rider
        where a.room=r.id and a.revision=r.revision and not exists(select 1 from joyryde_private.rider_blocks b where
          (b.blocker=me and b.blocked=a.rider) or (b.blocker=a.rider and b.blocked=me))), '[]'),
      'members',coalesce((select jsonb_agg(jsonb_build_object('handle',h.handle,'accepted',m.accepted))
        from joyryde_private.riding_room_members m join public.rider_handles h on h.user_id=m.rider where m.room=room_id),'[]'),
      'messages',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from
        (select m.id, m.body, m.sent_at, m.sender, m.sender=me as own, h.handle from joyryde_private.riding_room_messages m
          left join public.rider_handles h on h.user_id=m.sender where m.room=room_id
          and not exists(select 1 from joyryde_private.rider_blocks b where
            (b.blocker=me and b.blocked=m.sender) or (b.blocker=m.sender and b.blocked=me))
          order by m.id desc limit 50) t),'[]'))
      from joyryde_private.riding_rooms r where r.id=room_id);
  else
    raise exception 'Unknown group action';
  end if;
  return 'true';
end;
$$;
revoke all on function public.rider_rooms(text,jsonb) from public, anon;
grant execute on function public.rider_rooms(text,jsonb) to authenticated;

create function joyryde_private.notify_room_invitation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare payload jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'to', token, 'title', 'JOYRYDE', 'body', 'You have a riding group invitation.',
    'sound', 'default', 'channelId', 'group-messages', 'ttl', 86400,
    'data', jsonb_build_object('kind','roomInvite','roomId',new.room)
  )) into payload from (
    select token from joyryde_private.route_push_tokens
    where user_id=new.rider and registered_at>now()-interval '90 days'
    order by registered_at desc limit 5
  ) tokens;
  if payload is not null then
    perform net.http_post(url := 'https://exp.host/--/api/v2/push/send',
      body := payload, timeout_milliseconds := 5000);
  end if;
  return new;
exception when others then
  raise warning 'Group invitation push could not be queued';
  return new;
end;
$$;
revoke all on function joyryde_private.notify_room_invitation() from public, anon, authenticated;
create trigger notify_room_invitation after insert on joyryde_private.riding_room_members
for each row when (new.accepted = false) execute function joyryde_private.notify_room_invitation();
