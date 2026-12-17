-- Direct messages never use a room, ride, membership invitation or location.
create table joyryde_private.direct_messages (
 id bigint generated always as identity primary key,
 sender uuid not null references auth.users on delete cascade,
 recipient uuid not null references auth.users on delete cascade,
 client_id text not null check(length(client_id) between 1 and 90),
 body text not null check(length(trim(body)) between 1 and 1000),
 photo text check(length(photo)<=220000 and photo like '/9j/%'),
 reply bigint references joyryde_private.direct_messages on delete set null,
 sent_at timestamptz not null default now(),
 check(sender<>recipient), unique(sender,recipient,client_id)
);
create index direct_pair on joyryde_private.direct_messages(least(sender,recipient),greatest(sender,recipient),id desc);
create index direct_inbox on joyryde_private.direct_messages(recipient,sender,id desc);
create index direct_limit on joyryde_private.direct_messages(sender,sent_at desc);
create index direct_reply on joyryde_private.direct_messages(reply) where reply is not null;
create table joyryde_private.direct_state(
 rider uuid references auth.users on delete cascade, peer uuid references auth.users on delete cascade,
 seen bigint not null default 0, typing_until timestamptz, primary key(rider,peer)
);
create table joyryde_private.direct_reactions(
 msg bigint references joyryde_private.direct_messages on delete cascade,
 rider uuid references auth.users on delete cascade, emoji text not null,
 primary key(msg,rider)
);
alter table joyryde_private.direct_messages enable row level security;
alter table joyryde_private.direct_state enable row level security;
alter table joyryde_private.direct_reactions enable row level security;
revoke all on joyryde_private.direct_messages,joyryde_private.direct_state,joyryde_private.direct_reactions from public,anon,authenticated;

-- Privileged RPC is the sole client access path. Derive sender from auth and
-- recheck the accepted friendship and blocks on every operation, including photos.
create function public.friend_chat(op text,a jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=joyryde_private,pg_temp as $$
declare
 me uuid:=auth.uid(); other_id uuid:=(a->>'peer')::uuid;
 mid bigint:=(a->>'message')::bigint; target direct_messages%rowtype;
 result jsonb; cursor_id bigint:=coalesce((a->>'before')::bigint,9223372036854775807);
begin
 if me is null then raise exception 'Sign in required';end if;
 if op='inbox' then
   return coalesce((select jsonb_object_agg(x.friend,jsonb_build_object(
      'id',last_msg.id,'body',left(last_msg.body,80),'mine',last_msg.sender=me,
      'unread',(select count(*) from direct_messages m where m.sender=x.friend and m.recipient=me and m.id>coalesce(s.seen,0))))
    from (select case when f.sender=me then f.recipient else f.sender end friend
          from friendships f where f.accepted and me in (f.sender,f.recipient)) x
    join lateral (select d.id,d.sender,d.body from direct_messages d where
       least(d.sender,d.recipient)=least(me,x.friend) and greatest(d.sender,d.recipient)=greatest(me,x.friend)
       order by d.id desc limit 1) last_msg on true
    left join direct_state s on s.rider=me and s.peer=x.friend
    where visible_rider(x.friend)),'{}');
 end if;
 if other_id is null or other_id=me or not activity_friend(other_id) then raise exception 'Friendship unavailable';end if;
 if mid is not null then
   select * into target from direct_messages d where d.id=mid and
      ((d.sender=me and d.recipient=other_id) or (d.sender=other_id and d.recipient=me));
   if not found then raise exception 'Message unavailable';end if;
 end if;
 if op='read' and target.recipient=me then
   insert into direct_state(rider,peer,seen) values(me,other_id,mid)
    on conflict(rider,peer) do update set seen=greatest(direct_state.seen,excluded.seen);
   return 'true';
 elsif op='typing' then
   insert into direct_state(rider,peer,typing_until) values(me,other_id,now()+interval '5 seconds')
    on conflict(rider,peer) do update set typing_until=excluded.typing_until;
   return 'true';
 elsif op='report' and target.sender=other_id then
   if (select count(*) from rider_reports where reporter=me and created_at>now()-interval '24 hours')>=10 then raise exception 'Report limit reached';end if;
   insert into rider_reports(reporter,reported,reported_handle,reason,details)
   select me,other_id,h.handle,'other',left('Direct message #'||mid||': '||target.body,500)
     from public.rider_handles h where h.user_id=other_id;
   if not found then raise exception 'Report unavailable';end if;
   return 'true';
 elsif op='photo' and mid is not null then
   return coalesce(to_jsonb(target.photo),'null');
 elsif op='react' and mid is not null then
   if a->>'emoji' is null then delete from direct_reactions where msg=mid and rider=me;
   elsif a->>'emoji' in ('👍','❤️','😂','🔥','🏍️') then
     insert into direct_reactions(msg,rider,emoji) values(mid,me,a->>'emoji')
       on conflict(msg,rider) do update set emoji=excluded.emoji;
   else raise exception 'Invalid reaction';end if;
   return 'true';
 elsif op='send' then
   if (select count(*) from direct_messages d where d.sender=me and d.sent_at>now()-interval '1 minute')>=40
     then raise exception 'Slow down and retry';end if;
   insert into direct_messages(sender,recipient,client_id,body,photo,reply)
    values(me,other_id,a->>'key',trim(a->>'body'),a->>'photo',mid)
    on conflict(sender,recipient,client_id) do nothing;
   select d.id into mid from direct_messages d where d.sender=me and d.recipient=other_id and d.client_id=a->>'key';
   update direct_state set typing_until=null where rider=me and peer=other_id;
 elsif op is distinct from 'thread' then raise exception 'Invalid action';
 end if;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.id),'[]') into result from (
    select d.id,d.sent_at,d.body,d.sender,h.handle,d.sender=me as own,
      case when d.sender=me then d.client_id end as client_id,d.reply,left(parent.body,140) as quote,
      d.photo is not null as has_photo,
      (select jsonb_agg(jsonb_build_object('emoji',r.emoji,'mine',r.rider=me)) from direct_reactions r where r.msg=d.id) reactions
    from direct_messages d left join public.rider_handles h on h.user_id=d.sender
    left join direct_messages parent on parent.id=d.reply
    where least(d.sender,d.recipient)=least(me,other_id) and greatest(d.sender,d.recipient)=greatest(me,other_id)
      and (case when op='send' then d.id=mid else d.id<cursor_id end)
    order by d.id desc limit 50
 ) q;
 if op='send' then return result->0;end if;
 return jsonb_build_object('rows',result,
   'read',coalesce((select seen from direct_state where rider=me and peer=other_id),0),
   'typing',coalesce((select jsonb_build_array(h.handle) from direct_state s join public.rider_handles h on h.user_id=s.rider
     where s.rider=other_id and s.peer=me and s.typing_until>now()),'[]'));
end;$$;
revoke all on function public.friend_chat(text,jsonb) from public,anon,authenticated;
grant execute on function public.friend_chat(text,jsonb) to authenticated;

-- Signals contain no message text or images. Delivery failures do not undo a send.
create function joyryde_private.direct_alert() returns trigger
language plpgsql security definer set search_path='' as $$
declare payload jsonb;
begin
 begin
   perform realtime.send('{}'::jsonb,'refresh','joyryde-inbox:'||new.recipient::text,true);
 exception when others then raise warning 'Direct refresh unavailable';end;
 select jsonb_agg(jsonb_build_object('to',p.token,'title','JOYRYDE','body','New message from a friend.',
 'sound','default','channelId','direct-messages','ttl',86400,
 'data',jsonb_build_object('kind','directMessage','peer',new.sender,'owner',new.recipient))) into payload
 from (select token from joyryde_private.route_push_tokens where user_id=new.recipient
   and registered_at>now()-interval '90 days' order by registered_at desc limit 5) p;
 if payload is not null then
   perform net.http_post(url:='https://exp.host/--/api/v2/push/send',body:=payload,timeout_milliseconds:=5000);
 end if;
 return new;
exception when others then raise warning 'Direct notification unavailable';return new;
end;$$;
revoke all on function joyryde_private.direct_alert() from public,anon,authenticated;
create trigger joyryde_direct_alert after insert on joyryde_private.direct_messages
 for each row execute function joyryde_private.direct_alert();
