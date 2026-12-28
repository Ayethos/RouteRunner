-- Remove the authored row, letting reply and pinned references null themselves.
alter table joyryde_private.riding_room_messages
  drop constraint riding_room_messages_sender_fkey,
  add constraint riding_room_messages_sender_fkey foreign key(sender) references auth.users(id) on delete cascade;
create index if not exists room_messages_by_sender on joyryde_private.riding_room_messages(sender);

-- Track the author of shared assets separately from current group ownership.
alter table joyryde_private.riding_rooms
  add column picture_by uuid, add column description_by uuid, add column invite_by uuid;
create function joyryde_private.room_authorship() returns trigger language plpgsql set search_path='' as $$
begin
  if new.picture is distinct from old.picture then new.picture_by:=case when new.picture is not null then auth.uid() end; end if;
  if new.description is distinct from old.description then new.description_by:=case when new.description<>'' then auth.uid() end; end if;
  if new.invite is distinct from old.invite then new.invite_by:=case when new.invite is not null then auth.uid() end; end if;
  return new;
end $$;
revoke all on function joyryde_private.room_authorship() from public,anon,authenticated;
create trigger record_room_authors before update of picture,description,invite on joyryde_private.riding_rooms
for each row execute function joyryde_private.room_authorship();

-- Runs inside the Auth deletion transaction, including administrative deletion.
create function joyryde_private.erase_rider_content() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update joyryde_private.riding_rooms set pinned=null where pinned in
    (select id from joyryde_private.riding_room_messages where sender=old.id);
  delete from joyryde_private.rider_reports where reported=old.id or reporter=old.id;
  delete from joyryde_private.riding_room_pins p using joyryde_private.riding_rooms r
    where p.room=r.id and r.organiser=old.id;
  delete from joyryde_private.riding_room_attendance a using joyryde_private.riding_rooms r
    where a.room=r.id and r.organiser=old.id;
  update joyryde_private.room_results s set ended=now() from joyryde_private.riding_rooms r
    where s.room=r.id and s.revision=r.revision and s.ended is null and r.organiser=old.id;
  update joyryde_private.riding_rooms set ride=null,meetup=null,departure_at=null,started_at=null,
    organiser=null,revision=gen_random_uuid() where organiser=old.id;
  update joyryde_private.riding_rooms set picture=null where coalesce(picture_by,owner_id)=old.id;
  update joyryde_private.riding_rooms set description='' where coalesce(description_by,owner_id)=old.id;
  update joyryde_private.riding_rooms set invite=null,expires=null where invite_by=old.id or owner_id=old.id;
  -- Use the existing unowned-group election flow, never elevate an arbitrary member.
  update joyryde_private.riding_room_members m set vote=null from joyryde_private.riding_rooms r
    where r.id=m.room and r.owner_id=old.id;
  return old;
end $$;
revoke all on function joyryde_private.erase_rider_content() from public,anon,authenticated;
create trigger joyryde_erase_content before delete on auth.users for each row
  execute function joyryde_private.erase_rider_content();

-- Going is explicit entry. Stop revokes access but keeps status for rejoining.
alter table joyryde_private.riding_room_attendance add column pin_access boolean not null default true;
update joyryde_private.riding_room_attendance set pin_access=false where status<>'going' and active_at is null;

-- Patch only verified branches of the installed RPC and preserve grants.
do $migration$
declare f text:=pg_get_functiondef('public.rider_rooms(text,jsonb)'::regprocedure);
begin
  f:=replace(f,'status=excluded.status,active_at=null','status=excluded.status,pin_access=true,active_at=null');
  f:=replace(f,'revision=excluded.revision,active_at=now()','revision=excluded.revision,pin_access=true,active_at=now()');
  f:=replace(f,'riding_room_attendance set active_at=null','riding_room_attendance set pin_access=false,active_at=null');
  f:=replace(f,$src$'my_status',(select a.status$src$,$dst$'joined',exists(select 1 from joyryde_private.riding_room_attendance a
        where a.room=r.id and a.rider=me and a.revision=r.revision and a.pin_access),
      'my_status',(select a.status$dst$);
  f:=replace(f,$src$elsif action = 'pins' then$src$,$dst$elsif action = 'pins' then
    if not exists(select 1 from joyryde_private.riding_room_attendance a
      join joyryde_private.riding_rooms r on r.id=a.room and r.revision=a.revision
      where a.room=room_id and a.rider=me and a.pin_access and r.ride is not null
        and a.revision=(args->>'revision')::uuid) then return '[]'::jsonb; end if;$dst$);
  if regexp_count(f,'pin_access')<>5 then raise exception 'Unexpected room RPC version'; end if;
  execute f;
end $migration$;
