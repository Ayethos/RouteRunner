alter table joyryde_private.riding_room_messages add column client_id text;
create unique index riding_room_message_client_id
  on joyryde_private.riding_room_messages (room, sender, client_id);

create function public.rider_room_chat(room_id uuid, body_text text default null, message_key text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  message_id bigint;
begin
  if me is null or not exists (select 1 from joyryde_private.riding_room_members m
    where m.room = room_id and m.rider = me and m.accepted) then
    raise exception 'Group membership required';
  end if;
  if body_text is not null then
    if char_length(trim(body_text)) not between 1 and 1000
       or coalesce(char_length(message_key), 0) not between 1 and 80 then
      raise exception 'Invalid chat message';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text, 12));
    select m.id into message_id from joyryde_private.riding_room_messages m
      where m.room = room_id and m.sender = me and m.client_id = message_key;
    if message_id is null then
      if (select count(*) from joyryde_private.riding_room_messages m
        where m.room = room_id and m.sender = me and m.sent_at > now() - interval '1 minute') >= 30 then
        raise exception 'Wait a moment before sending more messages';
      end if;
      insert into joyryde_private.riding_room_messages (room, sender, body, client_id)
        values (room_id, me, trim(body_text), message_key) returning id into message_id;
    end if;
    return (select jsonb_build_object('id',m.id,'body',m.body,'sent_at',m.sent_at,
      'sender',m.sender,'own',true,'client_id',m.client_id,'handle',h.handle)
      from joyryde_private.riding_room_messages m left join public.rider_handles h on h.user_id = m.sender
      where m.id = message_id);
  end if;
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from (
    select m.id,m.body,m.sent_at,m.sender,m.sender=me as own,
      case when m.sender=me then m.client_id end as client_id,h.handle
    from joyryde_private.riding_room_messages m left join public.rider_handles h on h.user_id=m.sender
    where m.room=room_id and not exists (select 1 from joyryde_private.rider_blocks b
      where (b.blocker=me and b.blocked=m.sender) or (b.blocker=m.sender and b.blocked=me))
    order by m.id desc limit 50
  ) t), '[]');
end;
$$;
revoke all on function public.rider_room_chat(uuid,text,text) from public, anon;
grant execute on function public.rider_room_chat(uuid,text,text) to authenticated;
