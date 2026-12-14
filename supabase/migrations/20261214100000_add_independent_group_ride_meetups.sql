alter table joyryde_private.shared_routes add column meetup_spot jsonb;

create or replace function joyryde_private.manage_group_rides(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  other uuid;
  invited uuid[];
  plan_id uuid;
  departure timestamptz;
  meetup integer;
  spot jsonb;
  payload jsonb;
  response text;
  share_id uuid;
  result jsonb;
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'group_ride_sign_in_required';
  end if;

  if action in ('create', 'edit') and args ? 'meetup' then
    spot := args->'meetup';
    if jsonb_typeof(spot) is distinct from 'object'
      or jsonb_typeof(spot->'label') is distinct from 'string'
      or coalesce(char_length(btrim(spot->>'label')), 0) not between 1 and 160
      or jsonb_typeof(spot->'point') is distinct from 'array' then
      raise exception 'group_ride_invalid';
    end if;
    if jsonb_array_length(spot->'point') <> 2
      or jsonb_typeof(spot->'point'->0) is distinct from 'number'
      or jsonb_typeof(spot->'point'->1) is distinct from 'number' then
      raise exception 'group_ride_invalid';
    end if;
    if abs((spot->'point'->>0)::numeric) > 180 or abs((spot->'point'->>1)::numeric) > 90 then
      raise exception 'group_ride_invalid';
    end if;
    spot := jsonb_build_object('label', btrim(spot->>'label'), 'point', spot->'point');
  end if;

  if action = 'create' then
    select array_agg(distinct value::uuid order by value::uuid) into invited
      from jsonb_array_elements_text(args->'recipients');
    plan_id := gen_random_uuid();
    departure := (args->>'departure_at')::timestamptz;
    meetup := case when spot is not null then 0 else (args->>'meetup_index')::integer end;
    payload := args->'route';
    if coalesce(cardinality(invited), 0) not between 1 and 10 or me = any(invited)
      or departure is null or departure <= now() or departure > now() + interval '1 year'
      or payload is null or jsonb_typeof(payload) <> 'object' or octet_length(payload::text) > 480000
      or coalesce(char_length(payload->>'name'),0) not between 1 and 160
      or jsonb_typeof(payload->'lines') is distinct from 'array'
      or jsonb_typeof(payload->'waypoints') is distinct from 'array' then
      raise exception 'group_ride_invalid';
    end if;
    if meetup is null or meetup < 0 or meetup >= jsonb_array_length(payload->'waypoints') then
      raise exception 'group_ride_invalid';
    end if;
    foreach other in array invited loop
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(least(me,other)::text || greatest(me,other)::text, 1));
      if not exists (select 1 from joyryde_private.friendships f where f.accepted and
        ((f.sender = me and f.recipient = other) or (f.sender = other and f.recipient = me)))
        or exists (select 1 from joyryde_private.rider_blocks b where
        (b.blocker = me and b.blocked = other) or (b.blocker = other and b.blocked = me)) then
        raise exception 'route_share_friend_required';
      end if;
    end loop;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 19));
    select s.group_id into share_id from joyryde_private.shared_routes s
      where s.sender = me and s.group_id is not null and s.departure_at = departure
        and s.cancelled_at is null and s.meetup_index = meetup and s.meetup_spot is not distinct from spot and s.route = payload
      group by s.group_id having array_agg(s.recipient order by s.recipient) = invited limit 1;
    if share_id is not null then return to_jsonb(share_id); end if;
    if (select count(*) from joyryde_private.shared_routes s where s.sender = me and s.created_at > now() - interval '24 hours')
      + cardinality(invited) > 30 then raise exception 'route_share_limit'; end if;
    insert into joyryde_private.shared_routes(sender, recipient, route, group_id, departure_at, meetup_index, meetup_spot)
      select me, unnest(invited), payload, plan_id, departure, meetup, spot;
    return to_jsonb(plan_id);
  elsif action = 'edit' then
    plan_id := (args->>'group_id')::uuid;
    departure := (args->>'departure_at')::timestamptz;
    meetup := case when spot is not null then 0 else (args->>'meetup_index')::integer end;
    if plan_id is null or departure is null or departure <= now()
      or departure > now() + interval '1 year' or meetup is null or meetup < 0 then
      raise exception 'group_ride_invalid';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 19));
    select s.route into payload from joyryde_private.shared_routes s
      where s.group_id = plan_id and s.sender = me and s.cancelled_at is null
      limit 1;
    if not found then return null; end if;
    if meetup >= jsonb_array_length(payload->'waypoints') then raise exception 'group_ride_invalid'; end if;
    update joyryde_private.shared_routes
      set departure_at = departure, meetup_index = case when meetup_spot is not null then 0 else meetup end,
          meetup_spot = coalesce(spot, meetup_spot), read_at = null
      where group_id = plan_id and sender = me and cancelled_at is null
        and (departure_at, meetup_index, meetup_spot) is distinct from
          (departure, case when meetup_spot is not null then 0 else meetup end, coalesce(spot, meetup_spot));
    return joyryde_private.manage_group_rides('open', jsonb_build_object('group_id', plan_id));
  elsif action = 'cancel' then
    plan_id := (args->>'group_id')::uuid;
    if plan_id is null then raise exception 'group_ride_invalid'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 19));
    update joyryde_private.shared_routes
      set cancelled_at = now(), dismissed_at = coalesce(dismissed_at, now())
      where group_id = plan_id and sender = me and cancelled_at is null;
    return to_jsonb(found or exists (
      select 1 from joyryde_private.shared_routes
      where group_id = plan_id and sender = me and cancelled_at is not null
    ));
  elsif action = 'hosting' then
    return coalesce((select jsonb_agg(to_jsonb(q) order by q.departure_at) from (
      select s.group_id, s.departure_at, min(s.route->>'name') as name
      from joyryde_private.shared_routes s
      where s.sender = me and s.group_id is not null and s.cancelled_at is null and s.departure_at > now() - interval '1 day'
      group by s.group_id, s.departure_at order by s.departure_at limit 25
    ) q), '[]'::jsonb);
  elsif action in ('open', 'reply') then
    select s.id, s.group_id into share_id, plan_id from joyryde_private.shared_routes s
    where s.group_id is not null and s.cancelled_at is null and (
      (s.sender = me and s.group_id = (args->>'group_id')::uuid) or
      (s.id = (args->>'id')::uuid and s.recipient = me and s.dismissed_at is null
        and exists(select 1 from joyryde_private.friendships f where f.accepted and
          ((f.sender = me and f.recipient = s.sender) or (f.sender = s.sender and f.recipient = me)))
        and not exists(select 1 from joyryde_private.rider_blocks b where
          (b.blocker = me and b.blocked = s.sender) or (b.blocker = s.sender and b.blocked = me)))
    ) limit 1;
    if plan_id is null then return null; end if;
    if action = 'reply' then
      response := args->>'rsvp';
      if response is null or response not in ('going', 'maybe', 'declined') then raise exception 'group_ride_invalid'; end if;
      update joyryde_private.shared_routes set rsvp = response, read_at = coalesce(read_at, now())
        where id = share_id and recipient = me and dismissed_at is null and departure_at > now();
      if not found then raise exception 'group_ride_reply_closed'; end if;
    else
      update joyryde_private.shared_routes set read_at = now()
        where id = share_id and recipient = me and read_at is null;
    end if;
    select jsonb_build_object('group_id', s.group_id, 'departure_at', s.departure_at,
      'meetup_index', s.meetup_index, 'meetup', s.meetup_spot, 'route', s.route, 'host', h.handle, 'is_host', s.sender = me,
      'rsvp', case when s.recipient = me then s.rsvp end,
      'guests', case when s.sender = me then (
        select jsonb_agg(jsonb_build_object('handle', g.handle, 'rsvp', i.rsvp) order by g.handle)
        from joyryde_private.shared_routes i join public.rider_handles g on g.user_id = i.recipient
        where i.group_id = s.group_id and i.sender = me
      ) end)
    into result from joyryde_private.shared_routes s join public.rider_handles h on h.user_id = s.sender
    where s.id = share_id and s.cancelled_at is null;
    return result;
  end if;
  raise exception 'group_ride_invalid';
end;
$$;

drop trigger notify_group_ride_change on joyryde_private.shared_routes;
create trigger notify_group_ride_change
after update of departure_at, meetup_index, meetup_spot, cancelled_at on joyryde_private.shared_routes
for each row when (old.group_id is not null and old.dismissed_at is null and old.cancelled_at is null
  and (new.cancelled_at is not null or old.departure_at is distinct from new.departure_at
    or old.meetup_index is distinct from new.meetup_index
    or old.meetup_spot is distinct from new.meetup_spot))
execute function joyryde_private.notify_group_ride_change();
