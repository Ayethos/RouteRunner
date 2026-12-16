-- Only a signal crosses the socket. Data still comes from authenticated RPCs.
create policy joyryde_own_inbox on realtime.messages for select to authenticated
using (extension='broadcast' and realtime.topic()='joyryde-inbox:'||(select auth.uid())::text and topic=realtime.topic());
create function joyryde_private.signal_room_message() returns trigger
language plpgsql security definer set search_path='' as $$
declare recipient uuid;
begin
  for recipient in select m.rider from joyryde_private.riding_room_members m
    where m.room=new.room and m.accepted and m.rider<>new.sender and not exists
      (select from joyryde_private.rider_blocks b where
       (b.blocker=m.rider and b.blocked=new.sender) or (b.blocker=new.sender and b.blocked=m.rider))
  loop
    perform realtime.send('{}'::jsonb,'refresh','joyryde-inbox:'||recipient::text,true);
  end loop;
  return new;
exception when others then return new;
end;$$;
revoke all on function joyryde_private.signal_room_message() from public,anon,authenticated;
create trigger joyryde_signal after insert on joyryde_private.riding_room_messages
for each row execute function joyryde_private.signal_room_message();

create table joyryde_private.friend_highlights(
 rider uuid primary key references auth.users on delete cascade,
 awards int[] not null default '{}',km integer check(km between 0 and 100000000),
 rides integer check(rides between 0 and 10000000)
);
alter table joyryde_private.friend_highlights enable row level security;
revoke all on joyryde_private.friend_highlights from public,anon,authenticated;
create function public.rider_extras(op text,a jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=joyryde_private,pg_temp as $$
declare me uuid:=auth.uid(); target uuid; rid uuid;
begin
 if me is null then raise exception 'Sign in first'; end if;
 if op='publish' then
  insert into friend_highlights(rider,awards,km,rides)
   values(me,array(select distinct v::int from jsonb_array_elements_text(a->'awards') v where v::int between 0 and 7),
   (a->>'km')::int,(a->>'rides')::int)
   on conflict(rider) do update set awards=excluded.awards,km=excluded.km,rides=excluded.rides;
  return 'true';
 elsif op='profile' then
  target:=coalesce((a->>'id')::uuid,me);
  if target<>me and (not visible_rider(target) or not exists(select from friendships f where f.accepted
     and ((f.sender=me and f.recipient=target) or (f.sender=target and f.recipient=me)))) then raise exception 'Friends only';end if;
  return coalesce((select to_jsonb(h)-'rider' from friend_highlights h where rider=target),'{}');
 elsif op='summaries' then
  return coalesce((select jsonb_object_agg(m.room,jsonb_build_object('body',left(msg.body,95),'sent',msg.sent_at,
   'live',exists(select from riding_room_attendance t where t.room=m.room and t.revision=r.revision and
    t.active_at>now()-interval '12 seconds' and t.status='riding' and visible_rider(t.rider)),
   'started',r.started_at,'departure',r.departure_at,'archived',m.archived,'name',r.name))
   from riding_room_members m join riding_rooms r on r.id=m.room
   left join lateral(select x.body,x.sent_at from riding_room_messages x where x.room=m.room and visible_rider(x.sender) order by x.id desc limit 1) msg on true
   where m.rider=me and m.accepted),'{}');
 elsif op='past' then
  rid:=(a->>'room')::uuid;
  if not exists(select from riding_room_members where room=rid and rider=me and accepted) then raise exception 'Members only';end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.started desc) from (
   select revision,min(started) started,count(*) participants,bool_and(ended is not null) finished
   from room_results where room=rid and visible_rider(rider)
   group by revision order by min(started) desc limit 100) x),'[]');
 end if;
 raise exception 'Unknown operation';
end;$$;
revoke all on function public.rider_extras(text,jsonb) from public,anon;
grant execute on function public.rider_extras(text,jsonb) to authenticated;
