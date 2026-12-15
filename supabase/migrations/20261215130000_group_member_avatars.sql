create function public.rider_room_avatar_previews()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(viewer.room, jsonb_build_object(
    'members', preview.members, 'extra', preview.extra
  )), '{}'::jsonb)
  from joyryde_private.riding_room_members viewer
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'handle', people.handle,
      'avatar_jpeg', case when card.avatar_status = 'approved' then card.avatar_jpeg end
    ) order by people.handle), '[]'::jsonb) as members,
    greatest(coalesce(max(people.member_count), 0) - 6, 0) as extra
    from (
      select profile.handle, member.rider, count(*) over () as member_count
      from joyryde_private.riding_room_members member
      join public.rider_handles profile on profile.user_id = member.rider
      where member.room = viewer.room and member.accepted
        and not exists (
          select 1 from joyryde_private.rider_blocks b
          where (b.blocker = viewer.rider and b.blocked = member.rider)
             or (b.blocker = member.rider and b.blocked = viewer.rider)
        )
      order by profile.handle
      limit 6
    ) people
    left join joyryde_private.friend_cards card on card.user_id = people.rider
  ) preview
  where viewer.rider = auth.uid() and viewer.accepted;
$$;
revoke all on function public.rider_room_avatar_previews() from public, anon;
grant execute on function public.rider_room_avatar_previews() to authenticated;
