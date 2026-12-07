create table joyryde_private.friend_cards (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) <= 32),
  rank_level integer not null check (rank_level between 1 and 12)
);
alter table joyryde_private.friend_cards enable row level security;
revoke all on joyryde_private.friend_cards from public, anon, authenticated;

create function public.rider_friend_cards(card jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null or not exists (select 1 from public.rider_handles h where h.user_id = me) then
    raise exception 'social_sign_in_required';
  end if;
  if card is not null then
    insert into joyryde_private.friend_cards (user_id, display_name, rank_level)
      values (me, btrim(card->>'display_name'), (card->>'rank_level')::integer)
      on conflict (user_id) do update set display_name = excluded.display_name, rank_level = excluded.rank_level;
    return 'null'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'display_name', c.display_name, 'rank_level', c.rank_level))
    from joyryde_private.friendships f
    join joyryde_private.friend_cards c
      on c.user_id = case when f.sender = me then f.recipient else f.sender end
    where me in (f.sender, f.recipient) and f.accepted
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.rider_friend_cards(jsonb) from public, anon, authenticated;
grant execute on function public.rider_friend_cards(jsonb) to authenticated;
