-- A single receipt per rider and release of the notice + Terms. The database
-- supplies the time. No client edits, historical backfill or location data.
create table public.rider_safety_acceptances (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null check (version in ('2026-12-29.1')),
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);
alter table public.rider_safety_acceptances enable row level security;
revoke all on public.rider_safety_acceptances from public, anon, authenticated;
grant select, insert (user_id, version) on public.rider_safety_acceptances to authenticated;
create policy read_own_safety_receipts on public.rider_safety_acceptances
  for select to authenticated using ((select auth.uid()) = user_id);
create policy record_own_safety_receipt on public.rider_safety_acceptances
  for insert to authenticated with check ((select auth.uid()) = user_id);
