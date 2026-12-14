create function joyryde_private.notify_friend_request()
returns trigger language plpgsql security definer set search_path = '' as $$
declare messages jsonb;
begin
  if exists (select 1 from joyryde_private.rider_blocks b
    where (b.blocker = new.sender and b.blocked = new.recipient)
       or (b.blocker = new.recipient and b.blocked = new.sender)) then
    return new;
  end if;
  select jsonb_agg(jsonb_build_object(
    'to', t.token, 'title', 'JOYRYDE', 'body', 'You have a new friend request.',
    'channelId', 'friend-requests', 'ttl', 86400,
    'data', jsonb_build_object('kind', 'friendRequest')
  )) into messages from (
    select token from joyryde_private.route_push_tokens
    where user_id = new.recipient and registered_at > now() - interval '90 days'
    order by registered_at desc limit 5
  ) t;
  if messages is not null then
    perform net.http_post(url := 'https://exp.host/--/api/v2/push/send',
      body := messages, timeout_milliseconds := 5000);
  end if;
  return new;
exception when others then
  raise warning 'Friend request push could not be queued';
  return new;
end;
$$;
revoke all on function joyryde_private.notify_friend_request() from public, anon, authenticated;
create trigger notify_friend_request after insert on joyryde_private.friendships
for each row when (new.accepted = false)
execute function joyryde_private.notify_friend_request();
