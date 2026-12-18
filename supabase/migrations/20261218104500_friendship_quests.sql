-- Calculate social badges from accepted friendships, never from submitted IDs.
do $migration$
declare
  body text := pg_get_functiondef('public.rider_extras(text,jsonb)'::regprocedure);
begin
  if strpos(body,'v::int between 0 and 31 order by 1 limit 3')=0
     or strpos(body,'v::int between 0 and 31 order by 1))')=0 then
    raise exception 'Unexpected rider_extras definition';
  end if;
  body := replace(body,'v::int between 0 and 31 order by 1 limit 3',
    'v::int between 0 and 34 order by 1 limit 3');
  body := replace(body,'v::int between 0 and 31 order by 1))',$rewards$v::int between 0 and 31
      union select badge from (values (32,5),(33,10),(34,25)) as quests(badge,goal)
      where goal <= (
        select count(distinct other_id) from (
          select case when sender=me then recipient else sender end as other_id
          from friendships where accepted and me in (sender,recipient)
        ) friends where other_id<>me and visible_rider(other_id)
      ) order by 1))$rewards$);
  execute body;
end;
$migration$;
