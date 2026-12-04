create schema if not exists joyryde_private;
revoke all on schema joyryde_private from public, anon, authenticated;

create table joyryde_private.friendships (
  sender uuid not null references auth.users(id) on delete cascade,
  recipient uuid not null references auth.users(id) on delete cascade,
  accepted boolean not null default false,
  check (sender <> recipient),
  primary key (sender, recipient)
);
create unique index friendships_pair on joyryde_private.friendships
  (least(sender, recipient), greatest(sender, recipient));
create index friendships_recipient on joyryde_private.friendships (recipient);

create table joyryde_private.friend_locations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  share_id uuid not null,
  lon numeric(7,4) not null check (lon between -180 and 180),
  lat numeric(7,4) not null check (lat between -90 and 90),
  expires_at timestamptz not null
);
alter table joyryde_private.friendships enable row level security;
alter table joyryde_private.friend_locations enable row level security;
revoke all on all tables in schema joyryde_private from public, anon, authenticated;

create function public.rider_social(action text, args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  other uuid;
  share uuid;
  longitude numeric;
  latitude numeric;
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'social_sign_in_required';
  end if;

  case action
  when 'request' then
    select h.user_id into other from public.rider_handles h
      where h.handle = lower(ltrim(btrim(args->>'handle'), '@'));
    if other is null or other = me then raise exception 'social_handle_not_found'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 0));
    if (select count(*) from joyryde_private.friendships where sender = me and not accepted) >= 30 then
      raise exception 'social_pending_limit';
    end if;
    insert into joyryde_private.friendships (sender, recipient) values (me, other)
      on conflict do nothing;
  when 'accept' then
    other := (args->>'user_id')::uuid;
    update joyryde_private.friendships set accepted = true where sender = other and recipient = me;
  when 'remove' then
    other := (args->>'user_id')::uuid;
    delete from joyryde_private.friendships
      where (sender = me and recipient = other) or (sender = other and recipient = me);
  when 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('user_id', h.user_id, 'handle', h.handle,
        'status', case when f.accepted then 'friend' when f.recipient = me then 'incoming' else 'outgoing' end)
        order by h.handle)
      from joyryde_private.friendships f
      join public.rider_handles h on h.user_id = case when f.sender = me then f.recipient else f.sender end
      where me in (f.sender, f.recipient)
    ), '[]'::jsonb);
  when 'pins' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('user_id', h.user_id, 'handle', h.handle,
        'lon', p.lon, 'lat', p.lat, 'ttl_ms', floor(extract(epoch from (p.expires_at - now())) * 1000)))
      from joyryde_private.friendships f
      join joyryde_private.friend_locations p on p.user_id = case when f.sender = me then f.recipient else f.sender end
      join public.rider_handles h on h.user_id = p.user_id
      where me in (f.sender, f.recipient) and f.accepted and p.expires_at > now()
    ), '[]'::jsonb);
  when 'start', 'update' then
    longitude := (args->>'lon')::numeric;
    latitude := (args->>'lat')::numeric;
    if longitude is null or latitude is null or longitude not between -180 and 180
      or latitude not between -90 and 90 then raise exception 'social_invalid_position'; end if;
    if action = 'start' then
      share := gen_random_uuid();
      insert into joyryde_private.friend_locations (user_id, share_id, lon, lat, expires_at)
        values (me, share, longitude, latitude, now() + interval '20 seconds')
        on conflict (user_id) do update set share_id = excluded.share_id, lon = excluded.lon,
          lat = excluded.lat, expires_at = excluded.expires_at;
      return to_jsonb(share);
    end if;
    update joyryde_private.friend_locations set lon = longitude, lat = latitude, expires_at = now() + interval '20 seconds'
      where user_id = me and share_id = (args->>'share_id')::uuid and expires_at > now();
    return to_jsonb(found);
  when 'stop' then
    delete from joyryde_private.friend_locations where user_id = me and share_id = (args->>'share_id')::uuid;
  else
    raise exception 'social_invalid_action';
  end case;
  return 'null'::jsonb;
end;
$$;
revoke all on function public.rider_social(text, jsonb) from public, anon, authenticated;
grant execute on function public.rider_social(text, jsonb) to authenticated;
