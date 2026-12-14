create function joyryde_private.review_rider_reports(action text, report_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  moderator uuid := auth.uid();
begin
  if moderator is null or not exists (
    select 1 from joyryde_private.photo_moderators m where m.user_id = moderator
  ) then
    raise exception 'report_review_forbidden';
  end if;

  if action = 'queue' then
    return coalesce((
      select jsonb_agg(to_jsonb(q) order by q.created_at, q.id)
      from (
        select r.id::text as id, r.reported_handle, r.reason, r.details, r.created_at
        from joyryde_private.rider_reports r
        where r.reviewed_at is null
        order by r.created_at, r.id limit 25
      ) q
    ), '[]'::jsonb);
  elsif action = 'resolve' and report_id is not null then
    update joyryde_private.rider_reports
      set reviewed_at = now()
      where id = report_id and reviewed_at is null;
    return to_jsonb(found);
  end if;

  raise exception 'report_review_invalid';
end;
$$;

revoke all on function joyryde_private.review_rider_reports(text, bigint) from public, anon, authenticated;
grant usage on schema joyryde_private to authenticated;
grant execute on function joyryde_private.review_rider_reports(text, bigint) to authenticated;

create function public.rider_report_review(action text, report_id bigint default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select joyryde_private.review_rider_reports(action, report_id);
$$;

revoke all on function public.rider_report_review(text, bigint) from public, anon, authenticated;
grant execute on function public.rider_report_review(text, bigint) to authenticated;
