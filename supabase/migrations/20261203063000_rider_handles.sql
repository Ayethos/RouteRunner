create table public.rider_handles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,24}$'),
  changed_at timestamptz not null default now()
);
alter table public.rider_handles enable row level security;
revoke all on public.rider_handles from public, anon, authenticated;
grant select on public.rider_handles to authenticated;
grant insert (user_id, handle), update (handle) on public.rider_handles to authenticated;
create policy rider_handles_read on public.rider_handles for select to authenticated
  using ((select auth.uid()) = user_id);
create policy rider_handles_insert on public.rider_handles for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy rider_handles_update on public.rider_handles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.enforce_rider_handle_cooldown()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.handle is distinct from old.handle then
    if old.changed_at + interval '720 hours' > now() then
      raise exception using errcode = 'P0001', message = 'handle_cooldown';
    end if;
    new.changed_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_rider_handle_cooldown() from public, anon, authenticated;
create trigger rider_handle_cooldown before update on public.rider_handles
for each row execute function public.enforce_rider_handle_cooldown();
