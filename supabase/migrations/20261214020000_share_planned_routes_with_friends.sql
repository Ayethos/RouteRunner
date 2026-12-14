create table joyryde_private.shared_routes (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null references auth.users(id) on delete cascade,
  recipient uuid not null references auth.users(id) on delete cascade,
  route jsonb not null check (jsonb_typeof(route) = 'object' and octet_length(route::text) <= 480000),
  created_at timestamptz not null default now(),
  dismissed_at timestamptz
);
alter table joyryde_private.shared_routes enable row level security;
revoke all on joyryde_private.shared_routes from public, anon, authenticated;
create index shared_routes_recipient_idx on joyryde_private.shared_routes(recipient, created_at desc);
create index shared_routes_sender_idx on joyryde_private.shared_routes(sender, created_at desc);

create function joyryde_private.manage_shared_routes(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  other uuid;
  payload jsonb;
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'route_share_sign_in_required';
  end if;
  if action = 'send' then
    other := (args->>'recipient')::uuid;
    payload := args->'route';
    if other is null or other = me then raise exception 'route_share_friend_required'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(least(me,other)::text || greatest(me,other)::text, 1));
    if not exists (select 1 from joyryde_private.friendships f where f.accepted and
      ((f.sender = me and f.recipient = other) or (f.sender = other and f.recipient = me)))
      or exists (select 1 from joyryde_private.rider_blocks b where
      (b.blocker = me and b.blocked = other) or (b.blocker = other and b.blocked = me)) then
      raise exception 'route_share_friend_required';
    end if;
    if payload is null or jsonb_typeof(payload) <> 'object' or octet_length(payload::text) > 480000
      or coalesce(char_length(payload->>'name'),0) not between 1 and 160
      or jsonb_typeof(payload->'lines') is distinct from 'array' then
      raise exception 'route_share_invalid';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 19));
    if (select count(*) from joyryde_private.shared_routes s where s.sender = me and s.created_at > now() - interval '24 hours') >= 30 then
      raise exception 'route_share_limit';
    end if;
    insert into joyryde_private.shared_routes(sender, recipient, route) values (me, other, payload);
    return 'true'::jsonb;
  elsif action = 'list' then
    return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc, q.id) from (
      select s.id, h.handle, s.route, s.created_at
      from joyryde_private.shared_routes s
      join public.rider_handles h on h.user_id = s.sender
      where s.recipient = me and s.dismissed_at is null and exists (
        select 1 from joyryde_private.friendships f where f.accepted and
        ((f.sender = me and f.recipient = s.sender) or (f.sender = s.sender and f.recipient = me))
      ) and not exists (select 1 from joyryde_private.rider_blocks b where
        (b.blocker = me and b.blocked = s.sender) or (b.blocker = s.sender and b.blocked = me))
      order by s.created_at desc, s.id limit 25
    ) q), '[]'::jsonb);
  elsif action = 'dismiss' then
    update joyryde_private.shared_routes set dismissed_at = now()
      where id = (args->>'id')::uuid and recipient = me and dismissed_at is null;
    return to_jsonb(found);
  end if;
  raise exception 'route_share_invalid';
end;
$$;
revoke all on function joyryde_private.manage_shared_routes(text, jsonb) from public, anon, authenticated;
grant usage on schema joyryde_private to authenticated;
grant execute on function joyryde_private.manage_shared_routes(text, jsonb) to authenticated;

create function public.rider_shared_routes(action text, args jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select joyryde_private.manage_shared_routes(action, args);
$$;
revoke all on function public.rider_shared_routes(text, jsonb) from public, anon, authenticated;
grant execute on function public.rider_shared_routes(text, jsonb) to authenticated;
