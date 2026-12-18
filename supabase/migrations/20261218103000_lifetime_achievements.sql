-- Store only unlocked badge IDs. Featured badges are a separate opt-in list.
create table joyryde_private.rider_awards (
  rider uuid primary key references auth.users(id) on delete cascade,
  ids int[] not null default '{}'
);
alter table joyryde_private.rider_awards enable row level security;
revoke all on joyryde_private.rider_awards from public, anon, authenticated;

-- Preserve the deployed inbox and membership checks. Fail closed on schema drift.
do $migration$
declare
  body text := pg_get_functiondef('public.rider_extras(text,jsonb)'::regprocedure);
begin
  if strpos(body,'v::int between 0 and 7)')=0 or strpos(body,'if op=''publish'' then')=0 then
    raise exception 'Unexpected rider_extras definition';
  end if;
  body := replace(body,'v::int between 0 and 7)', 'v::int between 0 and 31 order by 1 limit 3)');
  body := replace(body,'if op=''publish'' then', $branch$if op='achievements' then
    insert into rider_awards as saved(rider,ids)
    values(me,array(select distinct v::int from jsonb_array_elements_text(a->'ids') v
      where v::int between 0 and 31 order by 1))
    on conflict(rider) do update set ids=array(
      select distinct id from unnest(saved.ids || excluded.ids) id order by id
    ) where not (saved.ids @> excluded.ids);
    return (select to_jsonb(ids) from rider_awards where rider=me);
  elsif op='publish' then$branch$);
  execute body;
end;
$migration$;
