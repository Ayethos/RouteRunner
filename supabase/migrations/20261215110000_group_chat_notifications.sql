alter table joyryde_private.riding_room_members
  add column last_read_message bigint not null default 0;

create function public.rider_room_unread(room_id uuid default null, through_message bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in to use group chat'; end if;
  if room_id is not null and through_message is not null then
    update joyryde_private.riding_room_members m
      set last_read_message = greatest(m.last_read_message, through_message)
      where m.room = room_id and m.rider = me and m.accepted
      and exists (select 1 from joyryde_private.riding_room_messages msg
        where msg.room = room_id and msg.id = through_message);
  end if;
  return coalesce((select jsonb_object_agg(m.room, counts.unread)
    from joyryde_private.riding_room_members m
    cross join lateral (
      select count(*) as unread from joyryde_private.riding_room_messages msg
      where msg.room = m.room and msg.id > m.last_read_message and msg.sender <> me
      and not exists (select 1 from joyryde_private.rider_blocks b where
        (b.blocker = me and b.blocked = msg.sender) or (b.blocker = msg.sender and b.blocked = me))
    ) counts where m.rider = me and m.accepted and counts.unread > 0), '{}'::jsonb);
end;
$$;
revoke all on function public.rider_room_unread(uuid,bigint) from public, anon;
grant execute on function public.rider_room_unread(uuid,bigint) to authenticated;

create function joyryde_private.notify_room_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare payload jsonb;
begin
  for payload in
    select jsonb_agg(jsonb_build_object(
      'to', tokens.token, 'title', 'JOYRYDE', 'body', 'New message in a riding group.',
      'sound', 'default', 'channelId', 'group-messages', 'ttl', 86400,
      'data', jsonb_build_object('kind', 'roomMessage', 'roomId', new.room)
    ))
    from (
      select t.token, (row_number() over (order by t.token) - 1) / 100 as batch
      from joyryde_private.riding_room_members m
      cross join lateral (
        select p.token from joyryde_private.route_push_tokens p
        where p.user_id = m.rider and p.registered_at > now() - interval '90 days'
        order by p.registered_at desc limit 5
      ) t
      where m.room = new.room and m.accepted and m.rider <> new.sender
        and not exists (select 1 from joyryde_private.rider_blocks b
          where (b.blocker = m.rider and b.blocked = new.sender)
             or (b.blocker = new.sender and b.blocked = m.rider))
    ) tokens group by tokens.batch
  loop
    perform net.http_post(url := 'https://exp.host/--/api/v2/push/send',
      body := payload, timeout_milliseconds := 5000);
  end loop;
  return new;
exception when others then
  raise warning 'Group message push could not be queued';
  return new;
end;
$$;
revoke all on function joyryde_private.notify_room_message() from public, anon, authenticated;
create trigger notify_room_message after insert on joyryde_private.riding_room_messages
for each row execute function joyryde_private.notify_room_message();
