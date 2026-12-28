-- Keep a reference to the authorised reported object, never a second copy of its photo.
alter table joyryde_private.rider_reports add column item_kind text,
  add column item_key text, add column outcome text;
create table joyryde_private.removed_media(fingerprint bytea primary key);
alter table joyryde_private.removed_media enable row level security;
revoke all on joyryde_private.removed_media from public, anon, authenticated;

-- Only attach provenance inside the existing RPCs, after the caller and object checks.
do $migration$
declare f text;
begin
  f:=pg_get_functiondef('public.rider_rooms(text,jsonb)'::regprocedure);
  f:=replace(f,'reported_handle, reason, details)','reported_handle, reason, details,item_kind,item_key)');
  f:=replace(f,$src$reported_message.body, 500));$src$,$dst$reported_message.body, 500),'room',((args->>'id')::bigint)::text);$dst$);
  if position('item_kind' in f)=0 or position('500),''room''' in f)=0 then raise exception 'Room report patch failed'; end if;
  execute f;
  f:=pg_get_functiondef('public.friend_chat(text,jsonb)'::regprocedure);
  f:=replace(f,'reported_handle,reason,details)','reported_handle,reason,details,item_kind,item_key)');
  f:=replace(f,'target.body,500)','target.body,500),''direct'',mid::text');
  if position('item_kind' in f)=0 or position('500),''direct''' in f)=0 then raise exception 'DM report patch failed'; end if;
  execute f;
  f:=pg_get_functiondef('public.ride_activity(text,jsonb)'::regprocedure);
  f:=replace(f,'reported_handle,reason,details)','reported_handle,reason,details,item_kind,item_key)');
  f:=replace(f,$src$||msg,500) from public.rider_handles$src$,$dst$||msg,500),
    case when a->>'comment' is null then 'post' else 'comment' end,coalesce((a->>'comment')::uuid,pid)::text from public.rider_handles$dst$);
  if position('item_kind' in f)=0 or position('''post'' else ''comment''' in f)=0 then raise exception 'Feed report patch failed'; end if;
  execute f;
end $migration$;

-- Screen writes on the server, including earlier clients and the legacy room chat RPC.
create function joyryde_private.screen_social_content() returns trigger
language plpgsql security definer set search_path='' as $$
declare words text; pic text;
begin
  if tg_table_name='riding_rooms' then
    words:=case when tg_op='INSERT' or new.name is distinct from old.name then new.name else '' end ||' '||
      case when tg_op='INSERT' or new.description is distinct from old.description then new.description else '' end;
    if tg_op='INSERT' or new.picture is distinct from old.picture then pic:=new.picture; end if;
  else
    if tg_op='INSERT' or new.body is distinct from old.body then words:=new.body; end if;
    if tg_table_name<>'ride_responses' then pic:=new.photo; end if;
  end if;
  -- Whole words only, to avoid blocking ordinary locations and surnames.
  if lower(normalize(coalesce(words,''),NFKC)) ~ '\m(nigg(er|a)s?|faggots?|kikes?|chinks?|kill (yourself|your self)|i(''ll| will) kill you|rape you|kys)\M' then
    raise exception 'Please remove abusive language before sharing.';
  end if;
  if pic is not null and (pic !~ '^/9j/[a-zA-Z0-9+/]+=*$' or exists(
    select from joyryde_private.removed_media where fingerprint=sha256(convert_to(rtrim(pic,'='),'UTF8')))) then
    raise exception 'This photo cannot be shared. Choose a different image.';
  end if;
  return new;
end $$;
revoke all on function joyryde_private.screen_social_content() from public,anon,authenticated;
create trigger screen_room before insert or update of name,description,picture on joyryde_private.riding_rooms
  for each row execute function joyryde_private.screen_social_content();
create trigger screen_chat before insert or update of body,photo on joyryde_private.riding_room_messages
  for each row execute function joyryde_private.screen_social_content();
create trigger screen_dm before insert or update of body,photo on joyryde_private.direct_messages
  for each row execute function joyryde_private.screen_social_content();
create trigger screen_feed before insert or update of body,photo on joyryde_private.ride_posts
  for each row execute function joyryde_private.screen_social_content();
create trigger screen_reply before insert or update of body on joyryde_private.ride_responses
  for each row execute function joyryde_private.screen_social_content();

create or replace function joyryde_private.review_rider_reports(action text,report_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r joyryde_private.rider_reports%rowtype; msg text; pic text; removed boolean;
begin
  if auth.uid() is null or not exists(select from joyryde_private.photo_moderators where user_id=auth.uid()) then
    raise exception 'report_review_forbidden';
  end if;
  if action='queue' then
    return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at,q.id) from (
      select x.id::text id,x.reported_handle,x.reason,x.details,x.created_at,x.item_kind
      from joyryde_private.rider_reports x where x.reviewed_at is null
      order by x.created_at,x.id limit 25) q),'[]');
  end if;
  select * into r from joyryde_private.rider_reports where id=report_id and reviewed_at is null for update;
  if not found then return 'false'; end if;
  if action='resolve' then
    update joyryde_private.rider_reports set reviewed_at=now(), outcome='resolved' where id=r.id;
    return 'true';
  end if;
  if action not in ('inspect','remove') or action is null then raise exception 'report_review_invalid'; end if;
  if r.item_kind='room' then
    select body,photo into msg,pic from joyryde_private.riding_room_messages where id=r.item_key::bigint and sender=r.reported for update;
    if action='remove' then delete from joyryde_private.riding_room_messages where id=r.item_key::bigint and sender=r.reported; end if;
  elsif r.item_kind='direct' then
    select body,photo into msg,pic from joyryde_private.direct_messages
      where id=r.item_key::bigint and sender=r.reported and recipient=r.reporter for update;
    if action='remove' then delete from joyryde_private.direct_messages where id=r.item_key::bigint and sender=r.reported and recipient=r.reporter; end if;
  elsif r.item_kind='post' then
    select body,photo into msg,pic from joyryde_private.ride_posts where id=r.item_key::uuid and rider=r.reported for update;
    if action='remove' then delete from joyryde_private.ride_posts where id=r.item_key::uuid and rider=r.reported; end if;
  elsif r.item_kind='comment' then
    select body into msg from joyryde_private.ride_responses where id=r.item_key::uuid and rider=r.reported for update;
    if action='remove' then delete from joyryde_private.ride_responses where id=r.item_key::uuid and rider=r.reported; end if;
  else raise exception 'No linked item'; end if;
  if action='inspect' then return jsonb_build_object('body',msg,'photo',pic); end if;
  if msg is null then return 'false'; end if;
  if pic is not null then
    insert into joyryde_private.removed_media values(sha256(convert_to(rtrim(pic,'='),'UTF8'))) on conflict do nothing;
  end if;
  update joyryde_private.rider_reports set reviewed_at=now(), outcome='removed',details=null
    where item_kind=r.item_kind and item_key=r.item_key and reviewed_at is null;
  return 'true';
end $$;
