alter table joyryde_private.friend_cards
  add column avatar_status text check (avatar_status in ('pending','approved','rejected')),
  add column avatar_revision uuid,
  add column avatar_submitted_at timestamptz,
  add column avatar_reviewed_at timestamptz,
  add column avatar_reviewed_by uuid references auth.users(id) on delete set null;

create table joyryde_private.photo_moderators (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table joyryde_private.photo_moderators enable row level security;
revoke all on joyryde_private.photo_moderators from public, anon, authenticated;

create function joyryde_private.queue_friend_avatar()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.avatar_jpeg is not distinct from old.avatar_jpeg then return new; end if;
  new.avatar_status := case when new.avatar_jpeg is not null then 'pending' end;
  new.avatar_revision := case when new.avatar_jpeg is not null then gen_random_uuid() end;
  new.avatar_submitted_at := case when new.avatar_jpeg is not null then now() end;
  new.avatar_reviewed_at := null;
  new.avatar_reviewed_by := null;
  return new;
end;
$$;
revoke all on function joyryde_private.queue_friend_avatar() from public, anon, authenticated;
create trigger queue_friend_avatar before insert or update of avatar_jpeg on joyryde_private.friend_cards
for each row execute function joyryde_private.queue_friend_avatar();

update joyryde_private.friend_cards
set avatar_status = 'pending', avatar_revision = gen_random_uuid(), avatar_submitted_at = now()
where avatar_jpeg is not null;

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
    select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'display_name', c.display_name, 'rank_level', c.rank_level, 'xp', c.xp, 'avatar_jpeg', case when c.avatar_status = 'approved' then c.avatar_jpeg end))
    from joyryde_private.friendships f
    join joyryde_private.friend_cards c
      on c.user_id = case when f.sender = me then f.recipient else f.sender end
    where me in (f.sender, f.recipient) and f.accepted
  ), '[]'::jsonb);
end;
$$;


create function public.rider_photo_review(action text, args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  moderator boolean;
begin
  if me is null then raise exception 'sign_in_required'; end if;
  if action = 'status' then
    return coalesce((select to_jsonb(c.avatar_status) from joyryde_private.friend_cards c where c.user_id = me), 'null'::jsonb);
  end if;
  select exists(select 1 from joyryde_private.photo_moderators m where m.user_id = me) into moderator;
  if action = 'access' then return to_jsonb(moderator); end if;
  if not moderator then raise exception 'photo_review_forbidden'; end if;
  if action = 'queue' then
    return coalesce((
      select jsonb_agg(to_jsonb(q) order by q.submitted_at)
      from (
        select c.user_id, h.handle, c.avatar_revision as revision, c.avatar_jpeg, c.avatar_submitted_at as submitted_at
        from joyryde_private.friend_cards c
        join public.rider_handles h on h.user_id = c.user_id
        where c.avatar_status = 'pending' and c.avatar_jpeg is not null
        order by c.avatar_submitted_at, c.user_id limit 12
      ) q
    ), '[]'::jsonb);
  end if;
  if action not in ('approve','reject') or action is null then raise exception 'photo_review_invalid'; end if;
  update joyryde_private.friend_cards
  set avatar_status = case when action = 'approve' then 'approved' else 'rejected' end,
      avatar_reviewed_at = now(), avatar_reviewed_by = me
  where user_id = (args->>'user_id')::uuid
    and avatar_revision = (args->>'revision')::uuid and avatar_status = 'pending';
  return to_jsonb(found);
end;
$$;
revoke all on function public.rider_photo_review(text, jsonb) from public, anon, authenticated;
grant execute on function public.rider_photo_review(text, jsonb) to authenticated;
