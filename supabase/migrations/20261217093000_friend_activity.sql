-- Opt-in summaries only. No route geometry, live locations or group membership in posts.
create table joyryde_private.ride_posts (
 id uuid primary key default gen_random_uuid(), rider uuid not null references auth.users on delete cascade,
 sent timestamptz not null default now(), body text not null check(length(body) between 1 and 400),
 photo text check(length(photo)<=220000 and photo like '/9j/%'), hidden boolean not null default false
);
create index ride_posts_author on joyryde_private.ride_posts(rider,sent desc);
create index ride_posts_time on joyryde_private.ride_posts(sent desc);
create table joyryde_private.ride_responses (
 id uuid primary key default gen_random_uuid(), post uuid not null references joyryde_private.ride_posts on delete cascade,
 rider uuid not null references auth.users on delete cascade, sent timestamptz not null default now(),
 body text check(length(body) between 1 and 300)
);
create index ride_responses_post on joyryde_private.ride_responses(post,sent desc);
create unique index ride_reaction on joyryde_private.ride_responses(post,rider) where body is null;
alter table joyryde_private.ride_posts enable row level security;
alter table joyryde_private.ride_responses enable row level security;
revoke all on joyryde_private.ride_posts,joyryde_private.ride_responses from public,anon,authenticated;

-- Called only from the restricted feed RPC. Check current relationships on every read and write.
create function joyryde_private.activity_friend(other_id uuid) returns boolean language sql stable set search_path='' as $$
 select other_id=auth.uid() or (joyryde_private.visible_rider(other_id) and exists (
 select from joyryde_private.friendships f where f.accepted and
 ((f.sender=auth.uid() and f.recipient=other_id) or (f.recipient=auth.uid() and f.sender=other_id))))
$$;
revoke all on function joyryde_private.activity_friend(uuid) from public,anon,authenticated;

create function public.ride_activity(op text,a jsonb default '{}') returns jsonb language plpgsql
security definer set search_path=joyryde_private,pg_temp as $$
declare me uuid:=auth.uid(); pid uuid:=(a->>'post')::uuid; author uuid; target uuid; msg text:=trim(a->>'body');
begin
 if me is null then raise exception 'Sign in first';end if;
 if op='plans' then
   return coalesce((select jsonb_agg(jsonb_build_object('room',r.id,'time',r.departure_at,'name',r.name,'joined',t.rider is not null,'muted',m.muted))
   from riding_rooms r join riding_room_members m on m.room=r.id and m.rider=me and m.accepted and not m.archived
   left join riding_room_attendance t on t.rider=me and t.room=r.id and t.revision=r.revision
   where r.ride is not null and r.started_at is null and r.departure_at>now() and visible_rider(r.organiser)),'[]');
 elsif op='finished' then
   return coalesce((select jsonb_agg(h.handle) from room_results x join public.rider_handles h on h.user_id=x.rider
    join riding_rooms r on r.id=x.room and r.revision=x.revision join riding_room_members m on m.room=r.id and m.rider=me and m.accepted
    where x.room=(a->>'room')::uuid and x.ended is not null and visible_rider(x.rider)
    and exists(select from riding_room_members y where y.room=x.room and y.rider=x.rider and y.accepted)),'[]');
 elsif op='list' then
   return coalesce((select jsonb_agg(to_jsonb(q) order by q.sent desc) from (
    select p.id,p.body,p.sent,p.hidden,p.photo,h.handle,p.rider=me as mine,
     (select count(*) from ride_responses x where x.post=p.id and x.body is null and activity_friend(x.rider)) as likes,
     exists(select from ride_responses x where x.post=p.id and x.body is null and x.rider=me) as liked,
     coalesce((select jsonb_agg(to_jsonb(c) order by c.sent) from (
      select x.id,x.body,x.sent,v.handle,x.rider=me as mine from ride_responses x join public.rider_handles v on v.user_id=x.rider
      where x.post=p.id and x.body is not null and activity_friend(x.rider) order by x.sent desc limit 20)c),'[]') as comments
    from ride_posts p join public.rider_handles h on h.user_id=p.rider
    where (not p.hidden or p.rider=me) and activity_friend(p.rider)
    and p.sent<coalesce((a->>'before')::timestamptz,'infinity') order by p.sent desc limit 10)q),'[]');
 elsif op='post' then
   if not exists(select from public.rider_handles where user_id=me) then raise exception 'Set your username first'; end if;
   if (select count(*) from ride_posts where rider=me and sent>now()-interval '1 hour')>=12 then raise exception 'Try again later';end if;
   insert into ride_posts(rider,body,photo) values(me,msg,nullif(a->>'photo',''));
   return 'true';
 end if;
 select rider into author from ride_posts where id=pid and (not hidden or rider=me) and activity_friend(rider) for update;
 if author is null then raise exception 'Post unavailable'; end if;
 if op='delete' and author=me then delete from ride_posts where id=pid;
 elsif op='visibility' and author=me then update ride_posts set hidden=(a->>'hidden')::boolean where id=pid;
 elsif op='like' then
   delete from ride_responses where post=pid and rider=me and body is null;
   if not found then insert into ride_responses(post,rider) values(pid,me);end if;
 elsif op='reply' then
   if (select count(*) from ride_responses where rider=me and sent>now()-interval '1 minute')>=10 then raise exception 'Slow down';end if;
   insert into ride_responses(post,rider,body) values(pid,me,coalesce(msg,''));
 elsif op='remove' then delete from ride_responses where post=pid and id=(a->>'comment')::uuid and (rider=me or author=me);
 elsif op='report' then
   if (select count(*) from rider_reports where reporter=me and created_at>now()-interval '1 day')>=10 then raise exception 'Report limit reached';end if;
   if a->>'comment' is null then select rider,body into target,msg from ride_posts where id=pid;
   else select rider,body into target,msg from ride_responses where id=(a->>'comment')::uuid and post=pid and activity_friend(rider);end if;
   if target is null or target=me then raise exception 'Invalid report';end if;
   insert into rider_reports(reporter,reported,reported_handle,reason,details)
   select me,target,handle,'other',left('Activity '||pid||': '||msg,500) from public.rider_handles where user_id=target;
 else raise exception 'Unavailable';end if;
 return 'true';
end;$$;
revoke all on function public.ride_activity(text,jsonb) from public,anon,authenticated;
grant execute on function public.ride_activity(text,jsonb) to authenticated;
