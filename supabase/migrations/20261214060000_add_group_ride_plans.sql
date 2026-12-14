alter table joyryde_private.shared_routes
  add column group_id uuid,
  add column departure_at timestamptz,
  add column meetup_index integer,
  add column rsvp text check (rsvp in ('going', 'declined'));
create index shared_routes_group_idx on joyryde_private.shared_routes(group_id) where group_id is not null;

create function joyryde_private.manage_group_rides(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  other uuid;
  invited uuid[];
  plan_id uuid;
  departure timestamptz;
  meetup integer;
  payload jsonb;
  response text;
  share_id uuid;
  result jsonb;
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'group_ride_sign_in_required';
  end if;

  if action = 'create' then
    select array_agg(distinct value::uuid order by value::uuid) into invited
      from jsonb_array_elements_text(args->'recipients');
    plan_id := gen_random_uuid();
    departure := (args->>'departure_at')::timestamptz;
    meetup := (args->>'meetup_index')::integer;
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
        and s.meetup_index = meetup and s.route = payload
      group by s.group_id having array_agg(s.recipient order by s.recipient) = invited limit 1;
    if share_id is not null then return to_jsonb(share_id); end if;
    if (select count(*) from joyryde_private.shared_routes s where s.sender = me and s.created_at > now() - interval '24 hours')
      + cardinality(invited) > 30 then raise exception 'route_share_limit'; end if;
    insert into joyryde_private.shared_routes(sender, recipient, route, group_id, departure_at, meetup_index)
      select me, unnest(invited), payload, plan_id, departure, meetup;
    return to_jsonb(plan_id);
  elsif action = 'hosting' then
    return coalesce((select jsonb_agg(to_jsonb(q) order by q.departure_at) from (
      select s.group_id, s.departure_at, min(s.route->>'name') as name
      from joyryde_private.shared_routes s
      where s.sender = me and s.group_id is not null and s.departure_at > now() - interval '1 day'
      group by s.group_id, s.departure_at order by s.departure_at limit 25
    ) q), '[]'::jsonb);
  elsif action in ('open', 'reply') then
    select s.id, s.group_id into share_id, plan_id from joyryde_private.shared_routes s
    where s.group_id is not null and (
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
      if response is null or response not in ('going', 'declined') then raise exception 'group_ride_invalid'; end if;
      update joyryde_private.shared_routes set rsvp = response, read_at = coalesce(read_at, now())
        where id = share_id and recipient = me and dismissed_at is null and departure_at > now();
      if not found then raise exception 'group_ride_reply_closed'; end if;
    else
      update joyryde_private.shared_routes set read_at = now()
        where id = share_id and recipient = me and read_at is null;
    end if;
    select jsonb_build_object('group_id', s.group_id, 'departure_at', s.departure_at,
      'meetup_index', s.meetup_index, 'route', s.route, 'host', h.handle, 'is_host', s.sender = me,
      'rsvp', case when s.recipient = me then s.rsvp end,
      'guests', case when s.sender = me then (
        select jsonb_agg(jsonb_build_object('handle', g.handle, 'rsvp', i.rsvp) order by g.handle)
        from joyryde_private.shared_routes i join public.rider_handles g on g.user_id = i.recipient
        where i.group_id = s.group_id and i.sender = me
      ) end)
    into result from joyryde_private.shared_routes s join public.rider_handles h on h.user_id = s.sender
    where s.id = share_id;
    return result;
  end if;
  raise exception 'group_ride_invalid';
end;
$$;
revoke all on function joyryde_private.manage_group_rides(text, jsonb) from public, anon, authenticated;
grant execute on function joyryde_private.manage_group_rides(text, jsonb) to authenticated;
create function public.rider_group_rides(action text, args jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select joyryde_private.manage_group_rides(action, args);
$$;
revoke all on function public.rider_group_rides(text, jsonb) from public, anon, authenticated;
grant execute on function public.rider_group_rides(text, jsonb) to authenticated;

create or replace function joyryde_private.notify_shared_route()
returns trigger language plpgsql security definer set search_path = '' as $$
declare messages jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'to', t.token, 'title', 'JOYRYDE', 'body', case when new.group_id is null then 'A friend shared a route with you.' else 'A friend invited you to a group ride.' end,
    'channelId', 'shared-routes', 'ttl', 86400,
    'data', jsonb_build_object('sharedRouteId', new.id)
  )) into messages from (
    select token from joyryde_private.route_push_tokens
    where user_id = new.recipient and registered_at > now() - interval '90 days'
    order by registered_at desc limit 5
  ) t;
  if messages is not null then
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := messages,
      timeout_milliseconds := 5000
    );
  end if;
  return new;
exception when others then
  raise warning 'Shared route push could not be queued';
  return new;
end;
$$;
