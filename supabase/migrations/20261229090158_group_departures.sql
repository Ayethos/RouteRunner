-- Keep the existing RPC, permissions and route/pin filters. This migration
-- changes behaviour on an explicit request only. It never sweeps old rooms.
do $migration$
declare
  f text := pg_get_functiondef('public.rider_rooms(text,jsonb)'::regprocedure);
  part text;
begin
  part := $s$'accepted', m.accepted,'archived',m.archived$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected group list'; end if;
  f := replace(f,part,part || $s$,'owner',m.accepted and coalesce(r.owner_id=me,false)$s$);

  part := $s$  elsif action = 'accept' then
    update joyryde_private.riding_room_members set accepted = true where room = room_id and rider = me;
    return to_jsonb(found);
  elsif action = 'leave' then
    select * into plan from joyryde_private.riding_rooms where id=room_id for update;
    if plan.owner_id=me then
      if exists(select 1 from joyryde_private.riding_room_members where room=room_id and accepted and rider<>me) then
        raise exception 'Transfer ownership in Members before leaving'; end if;
      update joyryde_private.riding_rooms set owner_id=null,invite=null,expires=null where id=room_id;
    end if;
    delete from joyryde_private.riding_room_members where room = room_id and rider = me;
    return 'true';
  end if;$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected group exit'; end if;
  f := replace(f,part,$s$  elsif action in ('accept','leave','disband') then
    -- Same lock order as joinLink, transfer and remove. Serialise the final
    -- accept/leave so a pending invitation can never inherit the group.
    select * into plan from joyryde_private.riding_rooms where id=room_id for update;
    if action='accept' then
      update joyryde_private.riding_room_members set accepted=true where room=room_id and rider=me;
      return to_jsonb(found);
    end if;
    declare
      joined boolean;
      owns boolean := coalesce(plan.owner_id=me,false);
      successor uuid;
    begin
      select m.accepted into joined from joyryde_private.riding_room_members m
        where m.room=room_id and m.rider=me for update;
      if not found then raise exception 'Group membership required'; end if;
      if action='disband' then
        if not joined or not owns then raise exception 'Owner required'; end if;
        -- Existing foreign keys cascade only records belonging to this room.
        delete from joyryde_private.riding_rooms where id=room_id and owner_id=me;
        return to_jsonb(found);
      end if;

      -- UI expectations are stale-state checks, never proof of authority.
      if (args ? 'pending' and (args->'pending') is distinct from to_jsonb(not joined))
         or (args ? 'owner' and (not joined or args->'owner' is distinct from to_jsonb(owns))) then
        raise exception 'Group membership changed. Refresh and try again.';
      end if;
      if joined and (owns or plan.organiser=me) then
        -- An existing owner takes the departing organiser's place. Otherwise
        -- prefer admins, then non-archived memberships. Resolve ties stably.
        select m.rider into successor from joyryde_private.riding_room_members m
          where m.room=room_id and m.accepted and m.rider<>me
          order by (m.rider=plan.owner_id) desc, m.admin desc, m.archived, m.rider
          limit 1 for update;
        if owns and successor is null then
          if args->'owner' is distinct from 'true'::jsonb then
            raise exception 'You are the last member. Confirm closing the group first.';
          end if;
          delete from joyryde_private.riding_rooms where id=room_id and owner_id=me;
          return to_jsonb(found);
        end if;
        if owns then
          update joyryde_private.riding_room_members
            set vote=null, admin=case when rider=successor then false else admin end
            where room=room_id and (vote is not null or rider=successor);
        end if;
      end if;
      -- A handoff does not restart the ride or alter anyone else's attendance.
      if joined and (owns or plan.organiser=me or plan.invite_by=me) then
        update joyryde_private.riding_rooms set
          owner_id=case when owns then successor else owner_id end,
          organiser=case when organiser=me then successor else organiser end,
          invite=case when owns or invite_by=me then null else invite end,
          expires=case when owns or invite_by=me then null else expires end
          where id=room_id;
      end if;
      delete from joyryde_private.riding_room_members where room=room_id and rider=me;
      return to_jsonb(found);
    end;
  end if;
  -- Recheck membership under the room lock for mutations which would
  -- otherwise race a simultaneous departure after the initial access check.
  if action in ('invite','route','plan','status','close','withdraw','depart') then
    perform 1 from joyryde_private.riding_rooms where id=room_id for update;
  end if;$s$);
  execute f;
end
$migration$;
