-- Wonder Cabinet newsletter — 008: sending that can be interrupted safely.
--
-- Before: a row stuck in 'sending' (the request was killed mid-batch, e.g. a
-- Vercel timeout) was silently taken again after 15 minutes, so pressing Send
-- again could email people a second time.
--
-- Now:
--   • a row left in 'sending' for over 3 minutes becomes 'unknown': we can't
--     tell whether the provider accepted it. claim_sends never takes 'unknown'
--     rows, so nobody is emailed twice by accident.
--   • resolve_unknown(issue, action, ids) lets the admin decide:
--       'mark_sent' → treat them as delivered (no email)
--       'resend'    → put them back in the queue (they may get it twice)
--     ids = null means every unknown row of the issue.
--   • issue_progress reports 'unknown' and only marks the issue 'sent' once
--     nothing is queued, sending or unknown.

alter table newsletter.sends drop constraint if exists sends_status_check;
alter table newsletter.sends add constraint sends_status_check
  check (status in ('queued','sending','sent','failed','bounced','complained','skipped','unknown'));

-- ── stale 'sending' rows → 'unknown' ──────────────────────────────────────
create or replace function newsletter.mark_stale_sends(p_issue_id uuid)
returns int language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_n int;
begin
  update newsletter.sends
     set status = 'unknown', error = 'Interrupted while sending: delivery not confirmed'
   where issue_id = p_issue_id and kind = 'issue'
     and status = 'sending' and queued_at < now() - interval '3 minutes';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── claim_sends: never re-take rows that may already have gone out ────────
create or replace function newsletter.claim_sends(p_issue_id uuid, p_limit int default 100)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_rows jsonb;
begin
  perform newsletter.mark_stale_sends(p_issue_id);

  -- subscribers who unsubscribed / bounced after being queued: don't send
  update newsletter.sends d set status = 'skipped'
    from newsletter.subscribers s
   where d.issue_id = p_issue_id and d.kind = 'issue'
     and d.status = 'queued' and s.id = d.subscriber_id and s.status <> 'active';

  with picked as (
    select d.id from newsletter.sends d
     where d.issue_id = p_issue_id and d.kind = 'issue' and d.status = 'queued'
     order by d.id
     limit greatest(1, least(coalesce(p_limit, 100), 100))
     for update skip locked
  ), claimed as (
    update newsletter.sends d
       set status = 'sending', attempts = d.attempts + 1, queued_at = now()
      from picked
     where d.id = picked.id
    returning d.id, d.subscriber_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'send_id', c.id, 'email', s.email, 'lang', s.lang,
           'unsubscribe_token', s.unsubscribe_token) order by c.id), '[]'::jsonb)
    into v_rows
    from claimed c join newsletter.subscribers s on s.id = c.subscriber_id;

  return v_rows;
end $$;

-- ── issue_progress: knows about 'unknown' ─────────────────────────────────
create or replace function newsletter.issue_progress(p_issue_id uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_counts  jsonb;
  v_left    int;
  v_unknown int;
  v_status  text;
begin
  perform newsletter.mark_stale_sends(p_issue_id);

  select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) into v_counts
    from (select status, count(*) n from newsletter.sends
           where issue_id = p_issue_id and kind = 'issue' group by status) t;

  select count(*) filter (where status in ('queued', 'sending')),
         count(*) filter (where status = 'unknown')
    into v_left, v_unknown
    from newsletter.sends where issue_id = p_issue_id and kind = 'issue';

  update newsletter.issues
     set status = 'sent', sent_at = coalesce(sent_at, now())
   where id = p_issue_id and status = 'sending' and v_left = 0 and v_unknown = 0
     and exists (select 1 from newsletter.sends where issue_id = p_issue_id and kind = 'issue');

  select status into v_status from newsletter.issues where id = p_issue_id;
  return jsonb_build_object('issue_status', v_status, 'remaining', v_left, 'unknown', v_unknown, 'counts', v_counts);
end $$;

-- ── resolve_unknown ───────────────────────────────────────────────────────
create or replace function newsletter.resolve_unknown(p_issue_id uuid, p_action text, p_ids bigint[] default null)
returns int language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_n int;
begin
  if p_action = 'mark_sent' then
    update newsletter.sends
       set status = 'sent', sent_at = coalesce(sent_at, now()),
           error = 'Marked as sent by admin after an interrupted send'
     where issue_id = p_issue_id and kind = 'issue' and status = 'unknown'
       and (p_ids is null or id = any(p_ids));
  elsif p_action = 'resend' then
    update newsletter.sends set status = 'queued', error = null
     where issue_id = p_issue_id and kind = 'issue' and status = 'unknown'
       and (p_ids is null or id = any(p_ids));
  else
    return 0;
  end if;
  get diagnostics v_n = row_count;
  if v_n > 0 and p_action = 'resend' then
    update newsletter.issues set status = 'sending' where id = p_issue_id and status = 'sent';
  end if;
  return v_n;
end $$;

revoke all on function newsletter.mark_stale_sends(uuid)                from public, anon, authenticated;
revoke all on function newsletter.resolve_unknown(uuid, text, bigint[]) from public, anon, authenticated;
grant execute on function newsletter.mark_stale_sends(uuid)                to service_role;
grant execute on function newsletter.resolve_unknown(uuid, text, bigint[]) to service_role;
