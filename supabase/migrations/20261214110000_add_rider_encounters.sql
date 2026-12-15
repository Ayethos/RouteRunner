alter table joyryde_private.friend_locations add column encounter_ride bigint;

create table joyryde_private.encounter_fixes (
  user_id uuid not null references auth.users(id) on delete cascade,
  share_id uuid not null,
  ride bigint not null,
  at_ms bigint not null,
  lon double precision not null,
  lat double precision not null,
  accuracy double precision not null,
  primary key (user_id, at_ms)
);
create index encounter_fixes_by_time on joyryde_private.encounter_fixes(at_ms);

create table joyryde_private.ride_encounters (
  rider uuid not null references auth.users(id) on delete cascade,
  ride bigint not null,
  other uuid not null references auth.users(id) on delete cascade,
  primary key (rider, ride, other)
);
alter table joyryde_private.encounter_fixes enable row level security;
alter table joyryde_private.ride_encounters enable row level security;
revoke all on joyryde_private.encounter_fixes, joyryde_private.ride_encounters from public, anon, authenticated;

create function public.rider_encounters(action text, args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  session_id uuid;
  ride_id bigint := (args->>'ride')::bigint;
  fix_ms bigint;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  x double precision;
  y double precision;
  accuracy_m double precision;
  before_fix joyryde_private.encounter_fixes%rowtype;
  longitude_scale double precision;
begin
  if me is null or ride_id is null or not exists (
    select 1 from public.rider_handles where user_id = me
  ) then raise exception 'encounter_unavailable'; end if;

  if action = 'list' then
    return coalesce((
      select jsonb_agg(row_to_json(q) order by q.handle) from (
        select h.user_id, h.handle,
          (select case when f.accepted then 'friend' when f.recipient = me then 'incoming' else 'outgoing' end
           from joyryde_private.friendships f
           where (f.sender = me and f.recipient = e.other) or (f.sender = e.other and f.recipient = me)
           order by f.accepted desc limit 1) as status
        from joyryde_private.ride_encounters e
        join public.rider_handles h on h.user_id = e.other
        where e.rider = me and e.ride = ride_id and not exists (
          select 1 from joyryde_private.rider_blocks b
          where (b.blocker = me and b.blocked = e.other) or (b.blocker = e.other and b.blocked = me)
        )
        order by h.handle limit 50
      ) q
    ), '[]'::jsonb);
  end if;

  session_id := (args->>'share_id')::uuid;
  if action = 'enable' then
    update joyryde_private.friend_locations set encounter_ride = ride_id
      where user_id = me and share_id = session_id and expires_at > clock_timestamp();
    return to_jsonb(found);
  elsif action = 'disable' then
    update joyryde_private.friend_locations set encounter_ride = null
      where user_id = me and share_id = session_id and encounter_ride = ride_id;
    delete from joyryde_private.encounter_fixes where user_id = me and share_id = session_id;
    return 'true'::jsonb;
  elsif action <> 'sample' then
    raise exception 'encounter_unavailable';
  end if;
  fix_ms := (args->>'timestamp')::bigint;
  x := (args->>'lon')::double precision;
  y := (args->>'lat')::double precision;
  accuracy_m := (args->>'accuracy')::double precision;
  if fix_ms is null or fix_ms < now_ms - 6000 or fix_ms > now_ms + 1000 or ride_id > fix_ms
    or x is null or x not between -180 and 180 or y is null or y not between -90 and 90
    or accuracy_m is null or accuracy_m not between 1 and 20 then return 'false'::jsonb; end if;

  perform 1 from joyryde_private.friend_locations l
    where l.user_id = me and l.share_id = session_id and l.encounter_ride = ride_id and l.expires_at > clock_timestamp()
    for update;
  if not found then return 'false'::jsonb; end if;

  delete from joyryde_private.encounter_fixes where at_ms < now_ms - 12000;
  select * into before_fix from joyryde_private.encounter_fixes p
    where p.user_id = me and p.share_id = session_id and p.ride = ride_id
      and p.at_ms >= fix_ms - 3000 and p.at_ms < fix_ms
    order by p.at_ms desc limit 1;
  insert into joyryde_private.encounter_fixes values (me, session_id, ride_id, fix_ms, x, y, accuracy_m)
    on conflict do nothing;
  if not found or before_fix.at_ms is null then return 'true'::jsonb; end if;

  longitude_scale := 111195 * greatest(0.001, cos(radians(y)));
  if abs(x - before_fix.lon) > 180 or
    power((x - before_fix.lon) * longitude_scale, 2) + power((y - before_fix.lat) * 111195, 2)
    > power((fix_ms - before_fix.at_ms) * 0.060, 2) then return 'true'::jsonb; end if;

  -- Compare only overlapping time windows from riders with active sharing and recent, good fixes.
  with candidates as (
    select a.user_id, a.ride, a.at_ms as ta, b.at_ms as tb,
      a.lon as ax, a.lat as ay, b.lon as bx, b.lat as by,
      greatest(a.accuracy,b.accuracy,before_fix.accuracy,accuracy_m) as uncertainty
    from joyryde_private.encounter_fixes a
    join joyryde_private.friend_locations l on l.user_id = a.user_id and l.share_id = a.share_id and l.encounter_ride = a.ride
      and l.expires_at > clock_timestamp()
    join lateral (
      select p.* from joyryde_private.encounter_fixes p
      where p.user_id = a.user_id and p.share_id = a.share_id and p.ride = a.ride
        and p.at_ms > a.at_ms and p.at_ms <= a.at_ms + 3000
      order by p.at_ms limit 1
    ) b on true
    where a.user_id <> me and a.at_ms between before_fix.at_ms - 3000 and fix_ms
      and b.at_ms >= before_fix.at_ms
      and abs(a.lat - y) < 0.004
      and abs(a.lon - x) * longitude_scale < 450
      and power((b.lon-a.lon)*longitude_scale,2) + power((b.lat-a.lat)*111195,2) <= power((b.at_ms-a.at_ms)*0.060,2)
      and not exists (
        select 1 from joyryde_private.rider_blocks z
        where (z.blocker = me and z.blocked = a.user_id) or (z.blocker = a.user_id and z.blocked = me)
      )
  ), offsets as (
    select user_id, ride, uncertainty, least(fix_ms,tb)-greatest(before_fix.at_ms,ta) as duration,
      ((x-before_fix.lon)*(greatest(before_fix.at_ms,ta)-before_fix.at_ms)::double precision/(fix_ms-before_fix.at_ms)
       + before_fix.lon - ax - (bx-ax)*(greatest(before_fix.at_ms,ta)-ta)::double precision/(tb-ta))*longitude_scale as dx,
      ((y-before_fix.lat)*(greatest(before_fix.at_ms,ta)-before_fix.at_ms)::double precision/(fix_ms-before_fix.at_ms)
       + before_fix.lat - ay - (by-ay)*(greatest(before_fix.at_ms,ta)-ta)::double precision/(tb-ta))*111195 as dy,
      ((x-before_fix.lon)/(fix_ms-before_fix.at_ms)-(bx-ax)/(tb-ta))*longitude_scale as vx,
      ((y-before_fix.lat)/(fix_ms-before_fix.at_ms)-(by-ay)/(tb-ta))*111195 as vy,
      (x-before_fix.lon)*longitude_scale/(fix_ms-before_fix.at_ms) as mx,
      (y-before_fix.lat)*111195/(fix_ms-before_fix.at_ms) as my,
      (bx-ax)*longitude_scale/(tb-ta) as ox, (by-ay)*111195/(tb-ta) as oy
    from candidates
  ), closest as (
    select *, greatest(0,least(duration::double precision,
      coalesce(-(dx*vx+dy*vy)/nullif(vx*vx+vy*vy,0),0))) as t from offsets
  ), matches as (
    select distinct user_id, ride from closest
    where power(dx+vx*t,2)+power(dy+vy*t,2) <= power(50-uncertainty,2)
      -- Riders moving in nearly parallel lines need to be in the same road corridor.
      and (mx*mx+my*my < 0.000016 or ox*ox+oy*oy < 0.000016
        or power(mx*oy-my*ox,2) > 0.04*(mx*mx+my*my)*(ox*ox+oy*oy)
        or power(mx*(dy+vy*t)-my*(dx+vx*t),2) <= 256*(mx*mx+my*my))
  )
  insert into joyryde_private.ride_encounters(rider,ride,other)
  select me, ride_id, user_id from matches
  union
  select user_id, ride, me from matches
  order by 1,2,3
  on conflict do nothing;
  return 'true'::jsonb;
end;
$$;
revoke all on function public.rider_encounters(text,jsonb) from public, anon, authenticated;
grant execute on function public.rider_encounters(text,jsonb) to authenticated;

create function joyryde_private.clear_encounter_fixes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from joyryde_private.encounter_fixes where user_id = old.user_id and share_id = old.share_id;
  return null;
end;
$$;
revoke all on function joyryde_private.clear_encounter_fixes() from public, anon, authenticated;
create trigger clear_encounter_fixes after delete on joyryde_private.friend_locations
for each row execute function joyryde_private.clear_encounter_fixes();
