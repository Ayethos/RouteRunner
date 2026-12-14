alter table joyryde_private.shared_routes add column read_at timestamptz;

create function joyryde_private.manage_route_notices(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  share_id uuid;
  result jsonb;
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'route_notice_sign_in_required';
  end if;
  if action is null or action not in ('unread', 'open') then raise exception 'invalid_route_notice_action'; end if;
  if action = 'open' then share_id := (args->>'id')::uuid; end if;
  select case when action = 'open' then jsonb_agg(to_jsonb(q))->0 else coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc, q.id), '[]'::jsonb) end
    into result
  from (
    select s.id, h.handle, s.created_at, case when action = 'open' then s.route end as route
    from joyryde_private.shared_routes s
    join public.rider_handles h on h.user_id = s.sender
    where s.recipient = me and s.dismissed_at is null
      and ((action = 'unread' and s.read_at is null) or (action = 'open' and s.id = share_id))
      and exists (select 1 from joyryde_private.friendships f where f.accepted and
        ((f.sender = me and f.recipient = s.sender) or (f.sender = s.sender and f.recipient = me)))
      and not exists (select 1 from joyryde_private.rider_blocks b where
        (b.blocker = me and b.blocked = s.sender) or (b.blocker = s.sender and b.blocked = me))
    order by s.created_at desc, s.id limit 25
  ) q;
  if action = 'open' and result is not null then
    update joyryde_private.shared_routes set read_at = now() where id = share_id and recipient = me and read_at is null;
  end if;
  return result;
end;
$$;

revoke all on function joyryde_private.manage_route_notices(text, jsonb) from public, anon, authenticated;
grant execute on function joyryde_private.manage_route_notices(text, jsonb) to authenticated;
create function public.rider_route_notices(action text, args jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select joyryde_private.manage_route_notices(action, args);
$$;
revoke all on function public.rider_route_notices(text, jsonb) from public, anon, authenticated;
grant execute on function public.rider_route_notices(text, jsonb) to authenticated;

