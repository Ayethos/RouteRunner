-- Checked against the current small production relations. Fail quickly on contention.
set local lock_timeout = '2s';
create index if not exists jr_riding_rooms_pinned on joyryde_private.riding_rooms (pinned);
create index if not exists jr_rider_reports_reported on joyryde_private.rider_reports (reported);
create index if not exists jr_friend_cards_avatar_reviewed_by on joyryde_private.friend_cards (avatar_reviewed_by);
create index if not exists jr_riding_room_members_vote on joyryde_private.riding_room_members (vote);
create index if not exists jr_riding_room_messages_reply on joyryde_private.riding_room_messages (reply);
create index if not exists jr_live_group_rides_host on joyryde_private.live_group_rides (host);
create index if not exists jr_live_group_members_rider on joyryde_private.live_group_members (rider);
create index if not exists jr_ride_encounters_other on joyryde_private.ride_encounters (other);
create index if not exists jr_riding_room_members_rider on joyryde_private.riding_room_members (rider);
create index if not exists jr_riding_rooms_organiser on joyryde_private.riding_rooms (organiser);
create index if not exists jr_unreviewed_ride_plans_room on joyryde_private.unreviewed_ride_plans (room);
create index if not exists jr_unreviewed_ride_plans_invite on joyryde_private.unreviewed_ride_plans (invite);
create index if not exists jr_unreviewed_ride_plans_owner_id on joyryde_private.unreviewed_ride_plans (owner_id);
create index if not exists jr_riding_rooms_owner_id on joyryde_private.riding_rooms (owner_id);
create index if not exists jr_room_reactions_rider on joyryde_private.room_reactions (rider);
create index if not exists jr_room_results_rider on joyryde_private.room_results (rider);
create index if not exists jr_ride_responses_rider on joyryde_private.ride_responses (rider);
create index if not exists jr_direct_state_peer on joyryde_private.direct_state (peer);
create index if not exists jr_direct_reactions_rider on joyryde_private.direct_reactions (rider);

alter table joyryde_private.rider_awards add column verified int[] not null default '{}';
-- Existing API continues to return the array understood by older clients.
CREATE OR REPLACE FUNCTION public.rider_extras(op text, a jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'joyryde_private', 'pg_temp'
AS $function$
declare me uuid:=auth.uid(); target uuid; rid uuid;
begin
 if me is null then raise exception 'Sign in first'; end if;
 if op in ('achievements','award_status') then
    -- No submitted ID is evidence. Only established relationships and
    -- completed sessions with a contribution qualify for server confirmation.
    with counts as (
      select (select count(*) from friendships where accepted and me in (sender,recipient)
        and visible_rider(case when sender=me then recipient else sender end)) friends,
        (select count(*) from room_results where rider=me and ended is not null and metres>0) rides
    ), evidence as (
      select array(select badge from (values (32,5),(33,10),(34,25)) q(badge,goal) where goal<=friends
        union select badge from (values (17,1),(18,5),(19,25)) g(badge,goal) where goal<=rides
        order by 1) confirmed from counts
    )
    insert into rider_awards as saved(rider,ids,verified)
    select me,array(select v::int from jsonb_array_elements_text(a->'ids') v
      where v::int between 0 and 31 union select unnest(confirmed) order by 1),confirmed from evidence
    on conflict(rider) do update set
      ids=array(select distinct id from unnest(saved.ids || excluded.ids) id order by id),
      verified=array(select distinct id from unnest(saved.verified || excluded.verified) id order by id)
      where not (saved.ids @> excluded.ids and saved.verified @> excluded.verified);
    if op='award_status' then
      return (select jsonb_build_object('ids',ids,'verified',verified) from rider_awards where rider=me);
    end if;
    return (select to_jsonb(ids) from rider_awards where rider=me);
  elsif op='publish' then
  insert into friend_highlights(rider,awards,km,rides)
   values(me,array(select distinct v::int from jsonb_array_elements_text(a->'awards') v where v::int between 0 and 34 and exists(select from rider_awards ra where ra.rider=me and v::int=any(ra.ids)) order by 1 limit 3),
   (a->>'km')::int,(a->>'rides')::int)
   on conflict(rider) do update set awards=excluded.awards,km=excluded.km,rides=excluded.rides;
  return 'true';
 elsif op='profile' then
  target:=coalesce((a->>'id')::uuid,me);
  if target<>me and (not visible_rider(target) or not exists(select from friendships f where f.accepted
     and ((f.sender=me and f.recipient=target) or (f.sender=target and f.recipient=me)))) then raise exception 'Friends only';end if;
  return coalesce((select (to_jsonb(h)-'rider') || jsonb_build_object('verified',array(select unnest(h.awards) intersect select unnest(verified) from rider_awards where rider=target)) from friend_highlights h where rider=target),'{}');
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
end;$function$;
revoke execute on function public.rider_extras(text,jsonb) from public, anon;
grant execute on function public.rider_extras(text,jsonb) to authenticated;

-- Bounded read under the existing account RLS policy. Clients compare the
-- revision between pages, discarding an inconsistent snapshot.
create function public.road_backup_page(start_at integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'stamp',updated_at,
    'more',greatest(jsonb_array_length(lines),jsonb_array_length(road_ids))>start_at+160,
    'lines',coalesce((select jsonb_agg(lines->i order by i)
      from generate_series(start_at,least(start_at+159,jsonb_array_length(lines)-1)) i),'[]'::jsonb),
    'road_ids',coalesce((select jsonb_agg(road_ids->i order by i)
      from generate_series(start_at,least(start_at+159,jsonb_array_length(road_ids)-1)) i),'[]'::jsonb))
  from public.road_backups where user_id=(select auth.uid()) and start_at between 0 and 2147483487
$$;
revoke all on function public.road_backup_page(integer) from public, anon;
grant execute on function public.road_backup_page(integer) to authenticated;
