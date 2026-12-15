create table joyryde_private.live_group_rides (
  group_id uuid primary key,
  host uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  ended_at timestamptz
);

create table joyryde_private.live_group_members (
  group_id uuid not null references joyryde_private.live_group_rides(group_id) on delete cascade,
  rider uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  participated boolean not null default false,
  lon double precision,
  lat double precision,
  fix_at timestamptz,
  primary key (group_id, rider)
);
alter table joyryde_private.live_group_rides enable row level security;
alter table joyryde_private.live_group_members enable row level security;
revoke all on joyryde_private.live_group_rides, joyryde_private.live_group_members from public, anon, authenticated;

create function public.rider_live_group(action text, args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  gid uuid := (args->>'group_id')::uuid;
  session joyryde_private.live_group_rides%rowtype;
  plan jsonb;
  host_id uuid;
  point_x double precision;
  point_y double precision;
  active_at timestamptz := clock_timestamp();
  pins jsonb;
begin
  if me is null or gid is null or action is null then raise exception 'live_group_unavailable'; end if;
  if action = 'recap' then
    if not exists (select 1 from joyryde_private.live_group_members m where m.group_id = gid and m.rider = me and m.participated)
      then return '[]'::jsonb; end if;
    return coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.rider, 'handle', h.handle) order by h.handle)
      from joyryde_private.live_group_members m join public.rider_handles h on h.user_id = m.rider
      where m.group_id = gid and m.rider <> me and m.participated and not exists (
        select 1 from joyryde_private.rider_blocks b
        where (b.blocker = me and b.blocked = m.rider) or (b.blocker = m.rider and b.blocked = me)
      )
    ), '[]'::jsonb);
  end if;

  -- A single lock orders joining, position updates, leaving and ending.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(gid::text, 37));

  if action = 'join' then
    plan := joyryde_private.manage_group_rides('open', args);
    if plan is null or (plan->>'group_id')::uuid is distinct from gid then raise exception 'live_group_unavailable'; end if;
    select s.sender into host_id from joyryde_private.shared_routes s
      where s.group_id = gid and s.cancelled_at is null limit 1;
    if host_id is null then raise exception 'live_group_unavailable'; end if;
    insert into joyryde_private.live_group_rides(group_id, host, expires_at)
      values (gid, host_id, active_at + interval '24 hours') on conflict do nothing;
  end if;

  select * into session from joyryde_private.live_group_rides where group_id = gid;
  if not found then return jsonb_build_object('active', false); end if;

  if action = 'end' then
    if session.host <> me then raise exception 'live_group_unavailable'; end if;
    update joyryde_private.live_group_rides set ended_at = coalesce(ended_at, active_at) where group_id = gid;
    update joyryde_private.live_group_members set left_at = coalesce(left_at, active_at), lon = null, lat = null, fix_at = null
      where group_id = gid;
    return jsonb_build_object('active', false);
  elsif action in ('leave','pause') then
    update joyryde_private.live_group_members
      set left_at = case when action = 'leave' then coalesce(left_at, active_at) else left_at end,
        lon = null, lat = null, fix_at = null
      where group_id = gid and rider = me;
    return jsonb_build_object('active', false);
  end if;

  if session.ended_at is not null or session.expires_at <= active_at or not exists (
    select 1 from joyryde_private.shared_routes s where s.group_id = gid and s.cancelled_at is null
  ) then return jsonb_build_object('active', false); end if;

  if session.host <> me and not exists (
    select 1 from joyryde_private.shared_routes s
    where s.group_id = gid and s.recipient = me and s.dismissed_at is null and s.cancelled_at is null
      and not exists (
        select 1 from joyryde_private.rider_blocks b
        where (b.blocker = me and b.blocked = session.host) or (b.blocker = session.host and b.blocked = me)
      )
  ) then return jsonb_build_object('active', false); end if;

  if action = 'join' then
    insert into joyryde_private.live_group_members(group_id, rider)
      values (gid, me) on conflict (group_id, rider) do update set left_at = null;
  elsif action <> 'sync' then
    raise exception 'live_group_unavailable';
  end if;
  if not exists (select 1 from joyryde_private.live_group_members where group_id = gid and rider = me and left_at is null)
    then return jsonb_build_object('active', false); end if;

  if action = 'sync' and args ? 'lon' and args ? 'lat' then
    point_x := (args->>'lon')::double precision;
    point_y := (args->>'lat')::double precision;
    if point_x between -180 and 180 and point_y between -90 and 90 then
      update joyryde_private.live_group_members set lon = point_x, lat = point_y, fix_at = active_at, participated = true
        where group_id = gid and rider = me and left_at is null;
    end if;
  end if;
  -- Expired positions are never returned. Discard old coordinates when the session is polled.
  update joyryde_private.live_group_members set lon = null, lat = null, fix_at = null
    where group_id = gid and fix_at <= active_at - interval '15 seconds';
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', m.rider, 'handle', h.handle, 'lon', m.lon, 'lat', m.lat,
    'age_ms', floor(extract(epoch from (active_at - m.fix_at)) * 1000)
  )), '[]'::jsonb) into pins
  from joyryde_private.live_group_members m join public.rider_handles h on h.user_id = m.rider
  where m.group_id = gid and m.rider <> me and m.left_at is null
    and m.fix_at > active_at - interval '15 seconds'
    and (m.rider = session.host or exists (
      select 1 from joyryde_private.shared_routes s
      where s.group_id = gid and s.recipient = m.rider and s.cancelled_at is null and s.dismissed_at is null
    ))
    and not exists (
      select 1 from joyryde_private.rider_blocks b
      where (b.blocker = me and b.blocked = m.rider) or (b.blocker = m.rider and b.blocked = me)
        or (b.blocker = session.host and b.blocked = m.rider) or (b.blocker = m.rider and b.blocked = session.host)
    );
  return jsonb_build_object('active', true, 'is_host', session.host = me, 'pins', pins);
end;
$$;
revoke all on function public.rider_live_group(text,jsonb) from public, anon, authenticated;
grant execute on function public.rider_live_group(text,jsonb) to authenticated;
