-- Rejoins are separate recordings. Keep the old aggregate as a compatibility
-- projection. Each rider can only update their own contribution through room_tools.
create table joyryde_private.room_segments (
 room uuid, revision uuid, rider uuid, recording text not null check (length(recording) between 1 and 90),
 metres integer not null check(metres between 0 and 20000000),
 roads integer not null check(roads between 0 and 1000000),
 primary key(room,revision,rider,recording),
 foreign key(room,revision,rider) references joyryde_private.room_results on delete cascade
);
alter table joyryde_private.room_segments enable row level security;
revoke all on joyryde_private.room_segments from public,anon,authenticated;
insert into joyryde_private.room_segments
  select room,revision,rider,'legacy',metres,coalesce(roads,0)
  from joyryde_private.room_results where metres is not null;

-- Close every open participant at the same instant, even after a lost heartbeat.
create function joyryde_private.close_previous_ride() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update joyryde_private.room_results set ended=greatest(started,statement_timestamp())
 where room=old.id and revision=old.revision and ended is null;
 return new;
end $$;
revoke all on function joyryde_private.close_previous_ride() from public,anon,authenticated;
create trigger end_previous_plan before update of revision on joyryde_private.riding_rooms
for each row when (old.revision is distinct from new.revision)
execute function joyryde_private.close_previous_ride();

create function joyryde_private.finish_leaving_rider() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update joyryde_private.room_results set ended=greatest(started,statement_timestamp())
 where room=old.room and rider=old.rider and ended is null;
 return old;
end $$;
revoke all on function joyryde_private.finish_leaving_rider() from public,anon,authenticated;
create trigger finish_leaving_rider after delete on joyryde_private.riding_room_members
for each row execute function joyryde_private.finish_leaving_rider();

-- For historical plans we only know the last participant event, never use
-- migration time as a ride duration.
with closed as (
 select s.room,s.revision,max(coalesce(s.ended,s.started)) as last_event
 from joyryde_private.room_results s join joyryde_private.riding_rooms r on r.id=s.room
 where r.revision is distinct from s.revision or r.ride is null group by s.room,s.revision
)
update joyryde_private.room_results s set ended=c.last_event
from closed c where c.room=s.room and c.revision=s.revision and s.ended is null;

CREATE OR REPLACE FUNCTION joyryde_private.room_tools(op text, a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'joyryde_private', 'pg_temp'
AS $function$
declare
  uid_ uuid:=auth.uid(); rid uuid:=(a->>'room')::uuid; rev uuid:=(a->>'revision')::uuid;
  mid bigint:=(a->>'message')::bigint; target uuid; boss boolean; manager boolean;
  g riding_rooms%rowtype; mine riding_room_members%rowtype;
  part text:=coalesce(a->>'recording','legacy'); total_m bigint; total_r bigint;
  pic text:=a->>'photo'; res jsonb; reaction text:=a->>'emoji'; token uuid;
begin
  if uid_ is null then raise exception 'Sign in first'; end if;
  if op='joinLink' then
    select * into g from riding_rooms where invite=(a->>'token')::uuid and expires>now() for update;
    if not found or exists(select 1 from riding_room_members m where m.room=g.id and m.accepted and not visible_rider(m.rider))
      then raise exception 'Invitation unavailable'; end if;
    if exists(select 1 from riding_room_members where room=g.id and rider=uid_ and accepted) then raise exception 'Already a member'; end if;
    insert into riding_room_members(room,rider,accepted) values(g.id,uid_,true)
      on conflict(room,rider) do update set accepted=true;
    update riding_rooms set invite=null,expires=null where id=g.id;
    return jsonb_build_object('id',g.id,'name',g.name);
  end if;
  if op in ('manage','picture','transfer','role','remove','vote','link','pin') then
    select * into g from riding_rooms where id=rid for update;
  else select * into g from riding_rooms where id=rid; end if;
  select * into mine from riding_room_members where room=rid and rider=uid_ and accepted;
  if not found then raise exception 'Group membership required'; end if;
  boss:=coalesce(g.owner_id=uid_,false); manager:=boss or mine.admin;
  if op in ('manage','picture','remove','link','pin') and not manager then raise exception 'Admin required'; end if;
  if op in ('role','transfer') and not boss then raise exception 'Owner required'; end if;
  if pic is not null and (length(pic)>220000 or pic !~ '^/9j/[a-zA-Z0-9+/]+=*$') then raise exception 'Choose a smaller JPEG'; end if;
  if mid is not null and not exists(select 1 from riding_room_messages m where m.room=rid and m.id=mid and visible_rider(m.sender))
    then raise exception 'Message unavailable'; end if;
  if op='manage' then
    update riding_rooms set description=trim(a->>'description') where id=rid;
  elsif op='picture' then
    if length(pic)>48000 then raise exception 'Choose a smaller picture'; end if;
    update riding_rooms set picture=pic where id=rid;
  elsif op='link' then
    token:=gen_random_uuid(); update riding_rooms set invite=token,expires=now()+interval '24 hours' where id=rid;
    return to_jsonb(token);
  elsif op in ('remove','role','transfer','vote') then
    select m.rider into target from riding_room_members m join public.rider_handles h on h.user_id=m.rider
      where m.room=rid and h.handle=a->>'handle' and (m.accepted or op='remove') and visible_rider(m.rider);
    if target is null or (target=uid_ and op<>'vote') or target=g.owner_id then raise exception 'Invalid member'; end if;
    if op='remove' then
      if not boss and exists(select 1 from riding_room_members where room=rid and rider=target and admin) then raise exception 'Owner required'; end if;
      delete from riding_room_members where room=rid and rider=target;
      update riding_rooms set invite=null,expires=null where id=rid;
    elsif op='role' then
      update riding_room_members set admin=(a->>'admin')::boolean where room=rid and rider=target;
      update riding_rooms set invite=null,expires=null where id=rid;
    else
      if op='vote' then
        if g.owner_id is not null then raise exception 'Owner already selected'; end if;
        update riding_room_members set vote=target where room=rid and rider=uid_;
        if exists(select 1 from riding_room_members where room=rid and accepted and vote is distinct from target) then return '"pending"'; end if;
      end if;
      update riding_rooms set owner_id=target,invite=null,expires=null where id=rid;
      update riding_room_members set vote=null,admin=case when rider in (target,uid_) then false else admin end where room=rid;
    end if;
  elsif op='prefs' then
    update riding_room_members set archived=coalesce((a->>'archived')::boolean,archived),
      muted=coalesce((a->>'muted')::boolean,muted) where room=rid and rider=uid_;
  elsif op='typing' then
    update riding_room_members set typing_until=now()+interval '5 seconds' where room=rid and rider=uid_;
  elsif op='pin' then
    update riding_rooms set pinned=mid where id=rid;
  elsif op='react' then
    if reaction is null then delete from room_reactions where message=mid and rider=uid_;
    elsif reaction in ('👍','❤️','😂','🔥','🏍️') then
      insert into room_reactions values(mid,uid_,reaction) on conflict(message,rider) do update set emoji=excluded.emoji;
    else raise exception 'Invalid reaction'; end if;
  elsif op='send' then
    if a->>'body' is null then raise exception 'Message required'; end if;
    res:=public.rider_room_chat(rid,a->>'body',a->>'key');
    update riding_room_messages set reply=mid, photo=pic, trip=case when pic is not null and
      exists(select 1 from room_results where room=rid and revision=rev and rider=uid_) then rev end
      where id=(res->>'id')::bigint and sender=uid_ and room=rid and sent_at=now();
    update riding_room_members set typing_until=null where room=rid and rider=uid_;
    return res||jsonb_build_object('has_photo',pic is not null);
  elsif op='photo' then
    return (select to_jsonb(photo) from riding_room_messages where id=mid and room=rid);
  elsif op='thread' then
    return jsonb_build_object('read',mine.last_read_message,'manager',manager,
    'typing',coalesce((select jsonb_agg(h.handle) from riding_room_members t join public.rider_handles h on h.user_id=t.rider
      where t.room=rid and t.accepted and t.rider<>uid_ and t.typing_until>now() and visible_rider(t.rider)),'[]'),
    'pin',(select jsonb_build_object('id',p.id,'body',p.body) from riding_room_messages p where p.room=rid and p.id=g.pinned and visible_rider(p.sender)),
    'rows',coalesce((select jsonb_agg(payload.j||jsonb_build_object('has_photo',m.photo is not null,
      'quote',case when visible_rider(q.sender) then left(q.body,120) end,
      'reactions',coalesce((select jsonb_agg(jsonb_build_object('emoji',e.emoji,'mine',e.rider=uid_)) from room_reactions e
        where e.message=m.id and visible_rider(e.rider)),'[]')) order by m.id)
      from (
        select t.* from riding_room_messages t where t.room=rid
          and t.id<coalesce((a->>'before')::bigint,9223372036854775807)
          and visible_rider(t.sender) order by t.id desc limit 50
      ) m left join public.rider_handles h on h.user_id=m.sender
      cross join lateral (select jsonb_build_object('id',m.id,'body',m.body,'sent_at',m.sent_at,
        'sender',m.sender,'own',m.sender=uid_,'handle',h.handle,
        'client_id',case when m.sender=uid_ then m.client_id end) as j) payload
      left join riding_room_messages q on q.id=m.reply and q.room=rid),'[]'));
  elsif op='contribute' then
    perform 1 from room_results where room=rid and revision=rev and rider=uid_ for update;
    if not found then raise exception 'No recorded group session'; end if;
    if part='legacy' and exists(select from room_segments where room=rid and revision=rev and rider=uid_ and recording<>'legacy')
      then raise exception 'Update JOYRYDE to share another segment'; end if;
    if part<>'legacy' and a->>'replace_legacy'='true' then
      delete from room_segments where room=rid and revision=rev and rider=uid_ and recording='legacy';
    end if;
    insert into room_segments(room,revision,rider,recording,metres,roads)
      values(rid,rev,uid_,part,(a->>'metres')::integer,(a->>'roads')::integer)
      on conflict(room,revision,rider,recording) do update set metres=excluded.metres,roads=excluded.roads;
    select sum(metres),sum(roads) into total_m,total_r from room_segments
      where room=rid and revision=rev and rider=uid_;
    update room_results set metres=total_m,roads=total_r where room=rid and revision=rev and rider=uid_;
  elsif op='results' then
    if rev is null then select revision into rev from room_results where room=rid and visible_rider(rider) order by started desc limit 1; end if;
    return jsonb_build_object('revision',rev,
      'segment',(select jsonb_build_object('metres',s.metres,'roads',s.roads) from room_segments s
        where s.room=rid and s.revision=rev and s.rider=uid_ and s.recording=part),
      'legacy',exists(select from room_segments s where s.room=rid and s.revision=rev and s.rider=uid_ and s.recording='legacy'),
      'people',coalesce((select jsonb_agg(jsonb_build_object(
      'handle',h.handle,'metres',rr.metres,'roads',rr.roads,'started',rr.started,'ended',rr.ended,'own',rr.rider=uid_))
      from room_results rr join public.rider_handles h on h.user_id=rr.rider where rr.room=rid and rr.revision=rev and visible_rider(rr.rider)),'[]'),
      'photos',coalesce((select jsonb_agg(m.id) from riding_room_messages m where m.room=rid and m.trip=rev and m.photo is not null and visible_rider(m.sender)),'[]'));
  else raise exception 'Unknown group operation'; end if;
  return 'true';
end; $function$;

alter table joyryde_private.route_push_tokens add column removal_receipt uuid unique;
create function public.retire_push_registration(receipt uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 delete from joyryde_private.route_push_tokens where removal_receipt=receipt;
 return true;
end $$;
revoke all on function public.retire_push_registration(uuid) from public;
grant execute on function public.retire_push_registration(uuid) to anon, authenticated;
CREATE OR REPLACE FUNCTION joyryde_private.manage_route_push(action text, push_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := auth.uid(); receipt uuid:=gen_random_uuid();
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'route_notice_sign_in_required';
  end if;
  if push_token is null or push_token !~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,120}\]$' then
    raise exception 'invalid_route_push_token';
  end if;
  if action = 'register' then
    insert into joyryde_private.route_push_tokens(token, user_id, removal_receipt)
      values (push_token, me, receipt) on conflict (token) do update set user_id = me, registered_at = now(),removal_receipt=receipt;
    return jsonb_build_object('receipt',receipt);
  elsif action = 'unregister' then
    delete from joyryde_private.route_push_tokens where token = push_token and user_id = me;
  else
    raise exception 'invalid_route_push_action';
  end if;
  return 'true'::jsonb;
end;
$function$;
-- Attach the recipient to every push. Patch only known payloads, without
-- changing the trigger grants or delivery endpoints.
do $migration$
declare f text; fn text;
begin
 foreach fn in array array['notify_room_invitation','notify_room_message','notify_shared_route','notify_friend_request','notify_group_ride_change'] loop
   f:=pg_get_functiondef(('joyryde_private.'||fn||'()')::regprocedure);
   if fn='notify_room_message' then
     f:=replace(f,'select t.token, (row_number()', 'select t.token, m.rider, (row_number()');
     f:=replace(f,$q$'roomId', new.room$q$,$q$'roomId', new.room,'owner',tokens.rider$q$);
   elsif fn='notify_room_invitation' then
     f:=replace(f,$q$'roomId',new.room$q$,$q$'roomId',new.room,'owner',new.rider$q$);
   else
     f:=replace(f,$q$'data', jsonb_build_object($q$,$q$'data', jsonb_build_object('owner',new.recipient,$q$);
   end if;
   if position('''owner''' in f)=0 or (fn='notify_room_message' and position('select t.token, m.rider,' in f)=0) then raise exception 'Unrecognised notification payload %',fn; end if;
   execute f;
 end loop;
end $migration$;
