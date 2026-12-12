-- Wonder Cabinet newsletter — 010: send one email to several lists.
-- issues.list_ids holds the chosen lists; empty or null means everyone who is
-- subscribed. issues.list_id stays (the first chosen list) for older readers.
-- A subscriber on more than one chosen list is queued once: sends already has
-- a unique (issue_id, subscriber_id) index for issue rows.

alter table newsletter.issues add column if not exists list_ids uuid[] not null default '{}';
update newsletter.issues set list_ids = array[list_id] where list_id is not null and list_ids = '{}';

-- the lists an issue goes to, or null for everyone
create or replace function newsletter.issue_lists(p_issue newsletter.issues)
returns uuid[] language sql immutable
as $$
  select coalesce(nullif(p_issue.list_ids, '{}'), case when p_issue.list_id is null then null else array[p_issue.list_id] end);
$$;

create or replace function newsletter.queue_issue(p_issue_id uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_issue newsletter.issues;
  v_lists uuid[];
  v_added int;
begin
  select * into v_issue from newsletter.issues where id = p_issue_id for update;
  if not found then return jsonb_build_object('result', 'invalid'); end if;
  if v_issue.status in ('sent', 'cancelled') then
    return jsonb_build_object('result', v_issue.status);
  end if;
  v_lists := newsletter.issue_lists(v_issue);

  insert into newsletter.sends (kind, issue_id, subscriber_id, to_email)
  select 'issue', v_issue.id, s.id, s.email
    from newsletter.subscribers s
   where s.status = 'active'
     and (v_lists is null or exists (
          select 1 from newsletter.list_members m where m.list_id = any (v_lists) and m.subscriber_id = s.id))
  on conflict (issue_id, subscriber_id) where kind = 'issue' do nothing;
  get diagnostics v_added = row_count;

  update newsletter.issues set status = 'sending' where id = v_issue.id;
  return jsonb_build_object('result', 'queued', 'added', v_added);
end $$;

-- active subscribers an issue would go to (its lists, or everyone), each counted once
create or replace function newsletter.issue_audience(p_issue_id uuid)
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  with i as (select newsletter.issue_lists(x) as lists from newsletter.issues x where x.id = p_issue_id)
  select jsonb_build_object(
    'total', count(s.id),
    'en', count(s.id) filter (where s.lang = 'en'),
    'ar', count(s.id) filter (where s.lang = 'ar'),
    'list_ids', coalesce(max(i.lists), '{}'))
  from i
  left join newsletter.subscribers s
    on s.status = 'active'
   and (i.lists is null
        or exists (select 1 from newsletter.list_members m
                    where m.list_id = any (i.lists) and m.subscriber_id = s.id));
$$;

revoke all on function newsletter.issue_lists(newsletter.issues) from public, anon, authenticated;
grant execute on function newsletter.issue_lists(newsletter.issues) to service_role;
revoke all on function newsletter.queue_issue(uuid) from public, anon, authenticated;
grant execute on function newsletter.queue_issue(uuid) to service_role;
revoke all on function newsletter.issue_audience(uuid) from public, anon, authenticated;
grant execute on function newsletter.issue_audience(uuid) to service_role;
