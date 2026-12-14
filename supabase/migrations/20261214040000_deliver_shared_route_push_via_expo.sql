create extension if not exists pg_net with schema extensions;

create table joyryde_private.route_push_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  registered_at timestamptz not null default now()
);
alter table joyryde_private.route_push_tokens enable row level security;
revoke all on joyryde_private.route_push_tokens from public, anon, authenticated;
create index route_push_tokens_user_idx on joyryde_private.route_push_tokens(user_id, registered_at desc);

create function joyryde_private.manage_route_push(action text, push_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'route_notice_sign_in_required';
  end if;
  if push_token is null or push_token !~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,120}\]$' then
    raise exception 'invalid_route_push_token';
  end if;
  if action = 'register' then
    insert into joyryde_private.route_push_tokens(token, user_id)
      values (push_token, me) on conflict (token) do update set user_id = me, registered_at = now();
  elsif action = 'unregister' then
    delete from joyryde_private.route_push_tokens where token = push_token and user_id = me;
  else
    raise exception 'invalid_route_push_action';
  end if;
  return 'true'::jsonb;
end;
$$;
revoke all on function joyryde_private.manage_route_push(text, text) from public, anon, authenticated;
grant execute on function joyryde_private.manage_route_push(text, text) to authenticated;
create function public.rider_route_push(action text, push_token text)
returns jsonb language sql security invoker set search_path = '' as $$
  select joyryde_private.manage_route_push(action, push_token);
$$;
revoke all on function public.rider_route_push(text, text) from public, anon, authenticated;
grant execute on function public.rider_route_push(text, text) to authenticated;

create function joyryde_private.notify_shared_route()
returns trigger language plpgsql security definer set search_path = '' as $$
declare messages jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'to', t.token, 'title', 'JOYRYDE', 'body', 'A friend shared a route with you.',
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
revoke all on function joyryde_private.notify_shared_route() from public, anon, authenticated;
create trigger notify_shared_route after insert on joyryde_private.shared_routes
for each row execute function joyryde_private.notify_shared_route();
