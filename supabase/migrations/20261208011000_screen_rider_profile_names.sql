create function joyryde_private.profile_name_allowed(value text)
returns boolean language sql immutable set search_path = '' as $$
  with normalized as (
    select lower(normalize(coalesce(value, ''), NFKC)) as name
  ), tokens as (
    select pg_catalog.translate(name, '013457@$!', 'oieastasi') as name from normalized
  )
  select not (name ~ '(^|[^a-z])(fuck|fucker|fucking|fucks|shit|bullshit|bitch|cunt|prick|dickhead|asshole|motherfucker|wanker|whore)([^a-z]|$)'
    or pg_catalog.regexp_replace(name, '[^a-z]', '', 'g') ~ '(nigg(er|a)|faggot|kike|chink|dyke|retard|motherfuck|dickhead|asshole|fuck|cunt)')
  from tokens;
$$;
revoke all on function joyryde_private.profile_name_allowed(text) from public, anon, authenticated;
create function joyryde_private.screen_profile_name()
returns trigger language plpgsql security definer set search_path = '' as $$
declare candidate text;
begin
  candidate := to_jsonb(new)->>tg_argv[0];
  if not joyryde_private.profile_name_allowed(candidate) then
    raise exception 'profile_name_banned';
  end if;
  return new;
end;
$$;
revoke all on function joyryde_private.screen_profile_name() from public, anon, authenticated;
create trigger rider_handle_screen before insert or update of handle on public.rider_handles
for each row execute function joyryde_private.screen_profile_name('handle');
create trigger friend_display_name_screen before insert or update of display_name on joyryde_private.friend_cards
for each row execute function joyryde_private.screen_profile_name('display_name');

create function public.check_rider_display_name(display_name text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign_in_required'; end if;
  return joyryde_private.profile_name_allowed(display_name);
end;
$$;
revoke all on function public.check_rider_display_name(text) from public, anon, authenticated;
grant execute on function public.check_rider_display_name(text) to authenticated;
