-- Called only on the rows already visible to the viewer in each pin query.
-- An empty revision map requests the first set of photos. Old clients receive no new fields.
create function joyryde_private.map_badge(rider_id uuid, revisions jsonb, is_friend boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when jsonb_typeof(revisions) = 'object' then coalesce((
    select jsonb_build_object(
      'rank_level', c.rank_level,
      'display_name', case when is_friend then c.display_name end,
      'avatar_revision', case when c.avatar_status = 'approved' then c.avatar_revision end,
      'avatar_jpeg', case when c.avatar_status = 'approved'
        and (revisions ->> rider_id::text) is distinct from c.avatar_revision::text then c.avatar_jpeg end
    )
    from joyryde_private.friend_cards c where c.user_id = rider_id
  ), '{}'::jsonb) else '{}'::jsonb end
$$;
revoke all on function joyryde_private.map_badge(uuid,jsonb,boolean) from public,anon,authenticated;

-- Keep the installed access, expiry and membership checks in place. Abort on drift.
do $migration$
declare
  f text;
  part text;
begin
  f := pg_get_functiondef('public.rider_social(text,jsonb)'::regprocedure);
  part := $s$'ttl_ms', floor(extract(epoch from (p.expires_at - now())) * 1000)))$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected friend pin projection'; end if;
  f := replace(f,part,left(part,-1) || $s$ || joyryde_private.map_badge(h.user_id,args->'map_badges',true))$s$);
  part := 'and f.accepted and p.expires_at > now()';
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected friend pin audience'; end if;
  f := replace(f,part,part || $s$
        and not exists (select 1 from joyryde_private.rider_blocks b
          where (b.blocker = me and b.blocked = h.user_id) or (b.blocker = h.user_id and b.blocked = me))$s$);
  execute f;

  f := pg_get_functiondef('public.rider_rooms(text,jsonb)'::regprocedure);
  part := $s$'ttl',extract(epoch from p.updated_at+interval '12 seconds'-now())))$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected room pin projection'; end if;
  f := replace(f,part,left(part,-1) || $s$ || joyryde_private.map_badge(p.rider,args->'map_badges',false))$s$);
  part := $s$public.rider_rooms('pins',jsonb_build_object('room',room_id,'revision',args->>'revision'))$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected room pin sync'; end if;
  f := replace(f,part,left(part,-2) || $s$,'map_badges',args->'map_badges'))$s$);
  execute f;

  f := pg_get_functiondef('public.rider_live_group(text,jsonb)'::regprocedure);
  part := $s$  )), '[]'::jsonb) into pins$s$;
  if array_length(string_to_array(f,part),1) <> 2 then raise exception 'Unexpected legacy pin projection'; end if;
  f := replace(f,part,$s$  ) || joyryde_private.map_badge(m.rider,args->'map_badges',false)), '[]'::jsonb) into pins$s$);
  execute f;
end
$migration$;
