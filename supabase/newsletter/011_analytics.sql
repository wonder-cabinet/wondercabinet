-- Wonder Cabinet newsletter — 011: analytics.
--   * link clicks: every link in an issue email goes through /api/news?a=c (signed),
--     which calls record_click and redirects. A click also counts as an open.
--   * unsubscribes per email: the unsubscribe link carries the send row, so
--     record_unsub can say which email made someone leave.
--   * deliveries: record_feedback also takes SES 'delivery' events (delivered_at).
--   * admin_analytics(): every sent email side by side + list growth by week.
--   * issue_links(issue): the links people clicked in one email.

alter table newsletter.sends add column if not exists delivered_at    timestamptz;
alter table newsletter.sends add column if not exists first_click_at  timestamptz;
alter table newsletter.sends add column if not exists click_count     int not null default 0;
alter table newsletter.sends add column if not exists unsubscribed_at timestamptz;

create table if not exists newsletter.clicks (
  id         bigserial primary key,
  send_id    bigint not null references newsletter.sends(id) on delete cascade,
  url        text not null,
  clicked_at timestamptz not null default now()
);
create index if not exists clicks_send_idx on newsletter.clicks (send_id);
alter table newsletter.clicks enable row level security;
revoke all on newsletter.clicks from public, anon, authenticated;
grant all on newsletter.clicks to service_role;
grant usage, select on sequence newsletter.clicks_id_seq to service_role;

create or replace function newsletter.record_click(p_send_id bigint, p_url text)
returns void language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
begin
  update newsletter.sends
     set click_count = click_count + 1,
         first_click_at = coalesce(first_click_at, now()),
         opened_at = coalesce(opened_at, now()),
         last_opened_at = coalesce(last_opened_at, now()),
         open_count = greatest(open_count, 1)
   where id = p_send_id and kind = 'issue';
  if found then
    insert into newsletter.clicks (send_id, url) values (p_send_id, left(p_url, 2000));
  end if;
end $$;

create or replace function newsletter.record_unsub(p_send_id bigint)
returns void language sql security definer
set search_path = newsletter, extensions, pg_temp
as $$
  update newsletter.sends set unsubscribed_at = coalesce(unsubscribed_at, now())
   where id = p_send_id and kind = 'issue';
$$;

-- 006's record_feedback, plus 'delivery'
create or replace function newsletter.record_feedback(
  p_kind text, p_message_id text, p_emails text[],
  p_bounce_type text default null, p_reason text default null)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_subs  int := 0;
  v_sends int := 0;
  v_hard  boolean := p_kind = 'complaint' or (p_kind = 'bounce' and p_bounce_type = 'Permanent');
begin
  if p_kind not in ('bounce', 'complaint', 'delivery') then
    return jsonb_build_object('result', 'invalid');
  end if;

  if p_kind = 'delivery' then
    if p_message_id is not null then
      update newsletter.sends set delivered_at = coalesce(delivered_at, now())
       where provider_message_id = p_message_id;
      get diagnostics v_sends = row_count;
    end if;
    return jsonb_build_object('result', 'ok', 'subscribers', 0, 'sends', v_sends);
  end if;

  if p_message_id is not null then
    update newsletter.sends
       set status = case when v_hard then (case when p_kind = 'bounce' then 'bounced' else 'complained' end) else status end,
           error  = left(coalesce(p_kind || ' ' || coalesce(p_bounce_type, '') || ': ' || coalesce(p_reason, ''), ''), 500)
     where provider_message_id = p_message_id;
    get diagnostics v_sends = row_count;
  end if;

  if v_hard and p_emails is not null then
    if p_kind = 'bounce' then
      update newsletter.subscribers
         set status = 'bounced', bounced_at = now(), bounce_type = p_bounce_type,
             bounce_reason = left(p_reason, 500)
       where email = any (select lower(btrim(e)) from unnest(p_emails) e)
         and status <> 'complained';
    else
      update newsletter.subscribers
         set status = 'complained', complained_at = now()
       where email = any (select lower(btrim(e)) from unnest(p_emails) e);
    end if;
    get diagnostics v_subs = row_count;
  end if;

  return jsonb_build_object('result', 'ok', 'subscribers', v_subs, 'sends', v_sends);
end $$;

create or replace function newsletter.admin_analytics()
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  select jsonb_build_object(
    'issues', coalesce((
      select jsonb_agg(row_to_json(t) order by t.sent_at desc nulls first, t.created_at desc)
      from (
        select i.id, i.title, i.subject_en, i.status, i.sent_at, i.created_at, i.list_ids,
               count(s.id)                                                        as recipients,
               count(s.id) filter (where s.status in ('sent', 'bounced', 'complained')) as sent,
               count(s.id) filter (where s.delivered_at is not null)              as delivered,
               count(s.id) filter (where s.status = 'failed')                     as failed,
               count(s.id) filter (where s.status = 'bounced')                    as bounced,
               count(s.id) filter (where s.status = 'complained')                 as complained,
               count(s.id) filter (where s.opened_at is not null)                 as opened,
               count(s.id) filter (where s.first_click_at is not null)            as clicked,
               coalesce(sum(s.click_count), 0)                                    as clicks,
               count(s.id) filter (where s.unsubscribed_at is not null)           as unsubscribed,
               min(s.queued_at)                                                   as first_queued
          from newsletter.issues i
          join newsletter.sends s on s.issue_id = i.id and s.kind = 'issue'
         where i.status <> 'draft'
         group by i.id
      ) t), '[]'::jsonb),
    'growth', coalesce((
      select jsonb_agg(row_to_json(g) order by g.week)
      from (
        select w::date as week,
               (select count(*) from newsletter.subscribers where created_at >= w and created_at < w + interval '7 days') as joined,
               (select count(*) from newsletter.subscribers where unsubscribed_at >= w and unsubscribed_at < w + interval '7 days') as unsubscribed,
               (select count(*) from newsletter.subscribers where coalesce(bounced_at, complained_at) >= w and coalesce(bounced_at, complained_at) < w + interval '7 days') as bounced,
               (select count(*) from newsletter.subscribers
                 where created_at < w + interval '7 days'
                   and (status in ('active', 'pending') or coalesce(unsubscribed_at, bounced_at, complained_at) >= w + interval '7 days')) as total
          from generate_series(date_trunc('week', now()) - interval '25 weeks', date_trunc('week', now()), interval '7 days') w
      ) g), '[]'::jsonb),
    'subscribers', (select jsonb_build_object(
        'active', count(*) filter (where status = 'active'),
        'unsubscribed', count(*) filter (where status = 'unsubscribed'),
        'bounced', count(*) filter (where status = 'bounced'),
        'complained', count(*) filter (where status = 'complained'),
        'joined_30d', count(*) filter (where created_at > now() - interval '30 days'),
        'left_30d', count(*) filter (where coalesce(unsubscribed_at, bounced_at, complained_at) > now() - interval '30 days'))
      from newsletter.subscribers));
$$;

create or replace function newsletter.issue_links(p_issue_id uuid)
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  select coalesce(jsonb_agg(row_to_json(t) order by t.clicks desc, t.url), '[]'::jsonb)
  from (
    select c.url, count(*) as clicks, count(distinct c.send_id) as people
      from newsletter.clicks c join newsletter.sends s on s.id = c.send_id
     where s.issue_id = p_issue_id
     group by c.url
     limit 100
  ) t;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'record_click(bigint,text)', 'record_unsub(bigint)',
    'record_feedback(text,text,text[],text,text)', 'admin_analytics()', 'issue_links(uuid)']
  loop
    execute format('revoke all on function newsletter.%s from public, anon, authenticated', f);
    execute format('grant execute on function newsletter.%s to service_role', f);
  end loop;
end $$;
