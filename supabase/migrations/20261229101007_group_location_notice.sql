-- The updated Terms explain automatic group pins. Keep prior receipts and
-- continue to accept both versions while older builds are installed.
alter table public.rider_safety_acceptances
  drop constraint rider_safety_acceptances_version_check,
  add constraint rider_safety_acceptances_version_check
    check (version in ('2026-12-29.1', '2026-12-29.2'));
