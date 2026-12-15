create table joyryde_private.riding_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  revision uuid not null default gen_random_uuid(),
  ride jsonb
);
create table joyryde_private.riding_room_members (
  room uuid references joyryde_private.riding_rooms on delete cascade,
  rider uuid references auth.users on delete cascade,
  accepted boolean not null default false,
  primary key (room, rider)
);
create table joyryde_private.riding_room_messages (
  id bigint generated always as identity primary key,
  room uuid not null references joyryde_private.riding_rooms on delete cascade,
  sender uuid references auth.users on delete set null,
  body text not null check (char_length(body) between 1 and 1000),
  sent_at timestamptz not null default now()
);
create index on joyryde_private.riding_room_messages (room, id desc);
create index on joyryde_private.riding_room_messages (room, sender, sent_at desc);
create table joyryde_private.riding_room_pins (
  room uuid,
  rider uuid,
  lon double precision not null check (lon between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  revision uuid not null,
  updated_at timestamptz not null default now(),
  primary key (room, rider),
  foreign key (room, rider) references joyryde_private.riding_room_members on delete cascade
);
alter table joyryde_private.riding_rooms enable row level security;
alter table joyryde_private.riding_room_members enable row level security;
alter table joyryde_private.riding_room_messages enable row level security;
alter table joyryde_private.riding_room_pins enable row level security;
revoke all on joyryde_private.riding_rooms, joyryde_private.riding_room_members,
  joyryde_private.riding_room_messages, joyryde_private.riding_room_pins from public, anon, authenticated;

create function public.rider_rooms(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  room_id uuid := (args->>'room')::uuid;
  other uuid;
  reported_message record;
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
  elsif action = 'route' then
    if jsonb_typeof(args->'route') is distinct from 'object' or octet_length((args->'route')::text) > 480000 then
      raise exception 'Invalid route';
    end if;
    update joyryde_private.riding_rooms set ride = args->'route', revision = gen_random_uuid() where id = room_id;
    delete from joyryde_private.riding_room_pins where room = room_id;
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
