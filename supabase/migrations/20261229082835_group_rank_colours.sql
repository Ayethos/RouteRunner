-- Use the level already stored on the rider card. Keep XP and display names
-- friend-only and preserve both membership and block filters in the existing RPCs.
do $migration$
declare
  f text;
  part text;
begin
  f := pg_get_functiondef('public.rider_room_avatar_previews()'::regprocedure);
  part := $s$'handle', people.handle,$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected room avatar projection'; end if;
  execute replace(f, part, part || $s$
      'self', people.rider = viewer.rider,
      'rank_level', card.rank_level,$s$);

  f := pg_get_functiondef('public.rider_room_member_profiles(uuid)'::regprocedure);
  part := $s$'accepted', member.accepted,$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected member profile projection'; end if;
  execute replace(f, part, part || $s$
    'self', member.rider = viewer.rider,
    'rank_level', case when member.accepted then card.rank_level end,$s$);
end
$migration$;
