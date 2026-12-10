-- Wonder Cabinet newsletter — 007: lists + admin page (stage 1).
-- Lists are groups of subscribers (e.g. "SendFox import", "Artists", "Press").
-- A subscriber can be on many lists. Their status (active / unsubscribed /
-- bounced / complained) is global: unsubscribing takes them off everything.
--
-- Functions used by the admin page (api/news.mjs?a=admin):
--   admin_lists()                                   → lists with member counts
--   admin_list_save(p_id, p_name, p_description)    → create (p_id null) or rename
--   admin_list_delete(p_id)                         → delete a list (subscribers stay)
--   admin_subscribers(p_q, p_status, p_list, p_limit, p_offset) → { total, rows }
--   admin_members(p_list, p_ids, p_add)             → add/remove subscribers to/from a list
--   admin_set_status(p_ids, p_status)               → 'active' or 'unsubscribed' only
--   admin_import(p_rows, p_list, p_source, p_dry)   → import [{email, name, lang}]; no email is sent
--   admin_stats()                                   → totals per status

-- ── tables ────────────────────────────────────────────────────────────────
alter table newsletter.subscribers add column if not exists name text;

create table if not exists newsletter.lists (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 80),
  description text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists lists_name_uq on newsletter.lists (lower(name));

create table if not exists newsletter.list_members (
  list_id       uuid not null references newsletter.lists(id) on delete cascade,
  subscriber_id uuid not null references newsletter.subscribers(id) on delete cascade,
  added_at      timestamptz not null default now(),
  primary key (list_id, subscriber_id)
);
create index if not exists list_members_sub_idx on newsletter.list_members (subscriber_id);

alter table newsletter.lists        enable row level security;
alter table newsletter.list_members enable row level security;
revoke all on newsletter.lists, newsletter.list_members from anon, authenticated;
grant all on newsletter.lists, newsletter.list_members to service_role;

-- an issue can go to one list; null = every active subscriber
alter table newsletter.issues add column if not exists list_id uuid references newsletter.lists(id) on delete set null;

-- ── lists ─────────────────────────────────────────────────────────────────
create or replace function newsletter.admin_lists()
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', l.id, 'name', l.name, 'description', l.description, 'created_at', l.created_at,
      'members', count(m.subscriber_id),
      'active', count(m.subscriber_id) filter (where s.status = 'active')) x
    from newsletter.lists l
    left join newsletter.list_members m on m.list_id = l.id
    left join newsletter.subscribers s on s.id = m.subscriber_id
    group by l.id) t;
$$;

create or replace function newsletter.admin_list_save(p_id uuid, p_name text, p_description text default null)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_id uuid;
begin
  if p_name is null or length(btrim(p_name)) = 0 then
    return jsonb_build_object('result', 'invalid');
  end if;
  if exists (select 1 from newsletter.lists where lower(name) = lower(btrim(p_name)) and id is distinct from p_id) then
    return jsonb_build_object('result', 'exists');
  end if;
  if p_id is null then
    insert into newsletter.lists (name, description) values (btrim(p_name), nullif(btrim(p_description), ''))
    returning id into v_id;
  else
    update newsletter.lists set name = btrim(p_name), description = nullif(btrim(p_description), ''), updated_at = now()
     where id = p_id returning id into v_id;
    if v_id is null then return jsonb_build_object('result', 'invalid'); end if;
  end if;
  return jsonb_build_object('result', 'ok', 'id', v_id);
end $$;

create or replace function newsletter.admin_list_delete(p_id uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
begin
  delete from newsletter.lists where id = p_id;
  return jsonb_build_object('result', case when found then 'ok' else 'invalid' end);
end $$;

-- ── subscribers ───────────────────────────────────────────────────────────
create or replace function newsletter.admin_subscribers(
  p_q text default null, p_status text default null, p_list uuid default null,
  p_limit int default 50, p_offset int default 0)
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  with f as (
    select s.* from newsletter.subscribers s
     where (p_status is null or s.status = p_status)
       and (p_list is null or exists (select 1 from newsletter.list_members m where m.list_id = p_list and m.subscriber_id = s.id))
       and (p_q is null or btrim(p_q) = '' or s.email::text ilike '%' || btrim(p_q) || '%' or s.name ilike '%' || btrim(p_q) || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'email', f.email, 'name', f.name, 'lang', f.lang, 'status', f.status,
        'source', coalesce(f.imported_from, f.source), 'created_at', f.created_at,
        'bounce_reason', f.bounce_reason,
        'lists', (select coalesce(jsonb_agg(l.name order by l.name), '[]'::jsonb)
                    from newsletter.list_members m join newsletter.lists l on l.id = m.list_id
                   where m.subscriber_id = f.id)
      ) order by f.created_at desc)
      from (select * from f order by created_at desc
            limit least(greatest(coalesce(p_limit, 50), 1), 5000) offset greatest(coalesce(p_offset, 0), 0)) f
    ), '[]'::jsonb));
$$;

create or replace function newsletter.admin_members(p_list uuid, p_ids uuid[], p_add boolean)
returns int language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_n int;
begin
  if p_add then
    insert into newsletter.list_members (list_id, subscriber_id)
    select p_list, unnest(p_ids) on conflict do nothing;
  else
    delete from newsletter.list_members where list_id = p_list and subscriber_id = any (p_ids);
  end if;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Only 'active' / 'unsubscribed' can be set by hand. Bounced and complained
-- addresses stay blocked: mailing them again hurts the sending reputation.
create or replace function newsletter.admin_set_status(p_ids uuid[], p_status text)
returns int language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_n int;
begin
  if p_status not in ('active', 'unsubscribed') then return 0; end if;
  update newsletter.subscribers
     set status = p_status,
         unsubscribed_at = case when p_status = 'unsubscribed' then now() else null end,
         confirmed_at = case when p_status = 'active' then coalesce(confirmed_at, now()) else confirmed_at end
   where id = any (p_ids) and status in ('active', 'unsubscribed', 'pending') and status <> p_status;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── import ────────────────────────────────────────────────────────────────
-- p_rows: [{ "email": "…", "name": "…", "lang": "en"|"ar" }]  (max 1000 per call)
-- New addresses become active subscribers (imported_from = p_source) with no
-- welcome email. Addresses already on file keep their status: someone who
-- unsubscribed, bounced or complained is NOT re-subscribed. Everyone valid
-- (and not blocked) is added to p_list if given.
-- p_dry = true: only counts, writes nothing.
create or replace function newsletter.admin_import(
  p_rows jsonb, p_list uuid default null, p_source text default 'import', p_dry boolean default true)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_new int; v_existing int; v_blocked int; v_invalid int; v_dupes int; v_listed int := 0;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then
    return jsonb_build_object('result', 'invalid');
  end if;

  drop table if exists _imp;
  create temp table _imp on commit drop as
  select lower(btrim(r->>'email')) as email,
         nullif(left(btrim(r->>'name'), 120), '') as name,
         case when lower(btrim(r->>'lang')) in ('ar', 'arabic', 'عربي', 'العربية') then 'ar' else 'en' end as lang,
         ord
    from jsonb_array_elements(p_rows) with ordinality as t(r, ord);

  select count(*) into v_invalid from _imp
   where email is null or length(email) > 254 or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  delete from _imp where email is null or length(email) > 254 or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';

  select count(*) - count(distinct email) into v_dupes from _imp;
  delete from _imp a using _imp b where a.email = b.email and a.ord > b.ord;

  select count(*) filter (where s.id is null),
         count(*) filter (where s.status in ('active', 'pending', 'unsubscribed')),
         count(*) filter (where s.status in ('bounced', 'complained'))
    into v_new, v_existing, v_blocked
    from _imp i left join newsletter.subscribers s on s.email = i.email;

  if not p_dry then
    insert into newsletter.subscribers (email, name, lang, status, source, imported_from, confirmed_at)
    select i.email, i.name, i.lang, 'active', 'import', left(coalesce(p_source, 'import'), 64), null
      from _imp i
     where not exists (select 1 from newsletter.subscribers s where s.email = i.email)
    on conflict (email) do nothing;

    -- fill in a missing name on existing records, never overwrite
    update newsletter.subscribers s set name = i.name
      from _imp i where s.email = i.email and s.name is null and i.name is not null;

    if p_list is not null then
      insert into newsletter.list_members (list_id, subscriber_id)
      select p_list, s.id from _imp i join newsletter.subscribers s on s.email = i.email
       where s.status not in ('bounced', 'complained')
      on conflict do nothing;
      get diagnostics v_listed = row_count;
    end if;
  end if;

  return jsonb_build_object('result', 'ok', 'dry', p_dry, 'new', v_new, 'existing', v_existing,
    'blocked', v_blocked, 'invalid', v_invalid, 'duplicates', v_dupes, 'added_to_list', v_listed);
end $$;

create or replace function newsletter.admin_stats()
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  select jsonb_build_object(
    'total', count(*),
    'active', count(*) filter (where status = 'active'),
    'unsubscribed', count(*) filter (where status = 'unsubscribed'),
    'bounced', count(*) filter (where status = 'bounced'),
    'complained', count(*) filter (where status = 'complained'),
    'pending', count(*) filter (where status = 'pending'),
    'lists', (select count(*) from newsletter.lists))
  from newsletter.subscribers;
$$;

-- queue_issue now respects issues.list_id
create or replace function newsletter.queue_issue(p_issue_id uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_issue newsletter.issues;
  v_added int;
begin
  select * into v_issue from newsletter.issues where id = p_issue_id for update;
  if not found then return jsonb_build_object('result', 'invalid'); end if;
  if v_issue.status in ('sent', 'cancelled') then
    return jsonb_build_object('result', v_issue.status);
  end if;

  insert into newsletter.sends (kind, issue_id, subscriber_id, to_email)
  select 'issue', v_issue.id, s.id, s.email
    from newsletter.subscribers s
   where s.status = 'active'
     and (v_issue.list_id is null or exists (
          select 1 from newsletter.list_members m where m.list_id = v_issue.list_id and m.subscriber_id = s.id))
  on conflict (issue_id, subscriber_id) where kind = 'issue' do nothing;
  get diagnostics v_added = row_count;

  update newsletter.issues set status = 'sending' where id = v_issue.id;
  return jsonb_build_object('result', 'queued', 'added', v_added);
end $$;

-- active subscribers an issue would go to (its list, or everyone)
create or replace function newsletter.issue_audience(p_issue_id uuid)
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  with i as (select list_id from newsletter.issues where id = p_issue_id)
  select jsonb_build_object(
    'total', count(*),
    'en', count(*) filter (where s.lang = 'en'),
    'ar', count(*) filter (where s.lang = 'ar'),
    'list_id', (select list_id from i))
  from newsletter.subscribers s
  where s.status = 'active'
    and ((select list_id from i) is null
         or exists (select 1 from newsletter.list_members m
                     where m.list_id = (select list_id from i) and m.subscriber_id = s.id));
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'admin_lists()', 'admin_list_save(uuid,text,text)', 'admin_list_delete(uuid)',
    'admin_subscribers(text,text,uuid,int,int)', 'admin_members(uuid,uuid[],boolean)',
    'admin_set_status(uuid[],text)', 'admin_import(jsonb,uuid,text,boolean)', 'admin_stats()',
    'issue_audience(uuid)']
  loop
    execute format('revoke all on function newsletter.%s from public, anon, authenticated', f);
    execute format('grant execute on function newsletter.%s to service_role', f);
  end loop;
end $$;
