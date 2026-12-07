alter table joyryde_private.friend_cards
  add column xp integer check (xp >= 0),
  add column avatar_jpeg text check (
    char_length(avatar_jpeg) <= 98304 and avatar_jpeg ~ '^/9j/[A-Za-z0-9+/]+={0,2}$'
  );

create or replace function public.rider_friend_cards(card jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'social_sign_in_required';
  end if;
  if card is not null then
    insert into joyryde_private.friend_cards as existing (user_id, display_name, rank_level, xp, avatar_jpeg)
      values (me, btrim(card->>'display_name'), (card->>'rank_level')::integer, (card->>'xp')::integer, card->>'avatar_jpeg')
      on conflict (user_id) do update set
        display_name = excluded.display_name, rank_level = excluded.rank_level,
        xp = coalesce(excluded.xp, existing.xp),
        avatar_jpeg = case when card ? 'avatar_jpeg' then excluded.avatar_jpeg else existing.avatar_jpeg end;
    return 'null'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'display_name', c.display_name, 'rank_level', c.rank_level, 'xp', c.xp, 'avatar_jpeg', c.avatar_jpeg))
    from joyryde_private.friendships f
    join joyryde_private.friend_cards c
      on c.user_id = case when f.sender = me then f.recipient else f.sender end
    where me in (f.sender, f.recipient) and f.accepted
  ), '[]'::jsonb);
end;
$$;
