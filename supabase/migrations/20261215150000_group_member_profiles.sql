create function public.rider_room_member_profiles(room_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'handle', h.handle,
    'accepted', member.accepted,
    'avatar_jpeg', case when member.accepted and card.avatar_status = 'approved' then card.avatar_jpeg end
  ) order by member.accepted desc, h.handle), '[]'::jsonb)
  from joyryde_private.riding_room_members viewer
  join joyryde_private.riding_room_members member on member.room = viewer.room
  join public.rider_handles h on h.user_id = member.rider
  left join joyryde_private.friend_cards card on card.user_id = member.rider
  where viewer.room = room_id and viewer.rider = auth.uid() and viewer.accepted
    and not exists (
      select 1 from joyryde_private.rider_blocks b
      where (b.blocker = viewer.rider and b.blocked = member.rider)
         or (b.blocker = member.rider and b.blocked = viewer.rider)
    );
$$;
revoke all on function public.rider_room_member_profiles(uuid) from public, anon;
grant execute on function public.rider_room_member_profiles(uuid) to authenticated;
