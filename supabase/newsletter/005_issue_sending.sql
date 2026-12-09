-- Wonder Cabinet newsletter — 005: sending issues.
-- The send queue is `newsletter.sends` (one row per issue × subscriber, from 001).
-- api/news.mjs?a=send drives it with these functions:
--
--   queue_issue(issue)          → queue every active subscriber not yet queued; issue → 'sending'
--   claim_sends(issue, limit)   → take up to `limit` queued rows and mark them 'sending'
--                                 (rows whose subscriber is no longer active become 'skipped';
--                                 rows stuck in 'sending' for 15 min are taken again)
--   finish_sends(results)       → write each row's outcome (sent / failed + message id / error)
--   issue_progress(issue)       → counts per status; marks the issue 'sent' once nothing is left
--   audience_count()            → active subscribers, per language
--
-- Failed rows stay 'failed' (attempts recorded); requeue_failed(issue) puts them back.

-- ── queue_issue ───────────────────────────────────────────────────────────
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
  on conflict (issue_id, subscriber_id) where kind = 'issue' do nothing;
  get diagnostics v_added = row_count;

  update newsletter.issues set status = 'sending' where id = v_issue.id;
  return jsonb_build_object('result', 'queued', 'added', v_added);
end $$;

-- ── claim_sends ───────────────────────────────────────────────────────────
create or replace function newsletter.claim_sends(p_issue_id uuid, p_limit int default 100)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_rows jsonb;
begin
  -- subscribers who unsubscribed / bounced after being queued: don't send
  update newsletter.sends d set status = 'skipped'
    from newsletter.subscribers s
   where d.issue_id = p_issue_id and d.kind = 'issue'
     and d.status = 'queued' and s.id = d.subscriber_id and s.status <> 'active';

  with picked as (
    select d.id from newsletter.sends d
     where d.issue_id = p_issue_id and d.kind = 'issue'
       and (d.status = 'queued'
            or (d.status = 'sending' and d.queued_at < now() - interval '15 minutes'))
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

-- ── finish_sends ──────────────────────────────────────────────────────────
-- p_results: [{ "send_id": 1, "ok": true, "provider": "resend", "id": "…" },
--             { "send_id": 2, "ok": false, "error": "…" }]
create or replace function newsletter.finish_sends(p_results jsonb)
returns int language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_n int;
begin
  update newsletter.sends d
     set status              = case when (r->>'ok')::boolean then 'sent' else 'failed' end,
         provider            = coalesce(r->>'provider', d.provider),
         provider_message_id = coalesce(r->>'id', d.provider_message_id),
         error               = case when (r->>'ok')::boolean then null else left(r->>'error', 500) end,
         sent_at             = case when (r->>'ok')::boolean then now() else d.sent_at end
    from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) r
   where d.id = (r->>'send_id')::bigint and d.status = 'sending';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── issue_progress ────────────────────────────────────────────────────────
create or replace function newsletter.issue_progress(p_issue_id uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_counts jsonb;
  v_left   int;
  v_status text;
begin
  select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) into v_counts
    from (select status, count(*) n from newsletter.sends
           where issue_id = p_issue_id and kind = 'issue' group by status) t;

  select count(*) into v_left from newsletter.sends
   where issue_id = p_issue_id and kind = 'issue' and status in ('queued', 'sending');

  update newsletter.issues
     set status = 'sent', sent_at = coalesce(sent_at, now())
   where id = p_issue_id and status = 'sending' and v_left = 0
     and exists (select 1 from newsletter.sends where issue_id = p_issue_id and kind = 'issue');

  select status into v_status from newsletter.issues where id = p_issue_id;
  return jsonb_build_object('issue_status', v_status, 'remaining', v_left, 'counts', v_counts);
end $$;

-- ── requeue_failed ────────────────────────────────────────────────────────
create or replace function newsletter.requeue_failed(p_issue_id uuid)
returns int language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_n int;
begin
  update newsletter.sends set status = 'queued', error = null
   where issue_id = p_issue_id and kind = 'issue' and status = 'failed' and attempts < 5;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    update newsletter.issues set status = 'sending' where id = p_issue_id and status = 'sent';
  end if;
  return v_n;
end $$;

-- ── audience_count ────────────────────────────────────────────────────────
create or replace function newsletter.audience_count()
returns jsonb language sql security definer stable
set search_path = newsletter, extensions, pg_temp
as $$
  select jsonb_build_object(
    'total', count(*),
    'en', count(*) filter (where lang = 'en'),
    'ar', count(*) filter (where lang = 'ar'))
  from newsletter.subscribers where status = 'active';
$$;

revoke all on function newsletter.queue_issue(uuid)          from public, anon, authenticated;
revoke all on function newsletter.claim_sends(uuid, int)     from public, anon, authenticated;
revoke all on function newsletter.finish_sends(jsonb)        from public, anon, authenticated;
revoke all on function newsletter.issue_progress(uuid)       from public, anon, authenticated;
revoke all on function newsletter.requeue_failed(uuid)       from public, anon, authenticated;
revoke all on function newsletter.audience_count()           from public, anon, authenticated;
grant execute on function newsletter.queue_issue(uuid)       to service_role;
grant execute on function newsletter.claim_sends(uuid, int)  to service_role;
grant execute on function newsletter.finish_sends(jsonb)     to service_role;
grant execute on function newsletter.issue_progress(uuid)    to service_role;
grant execute on function newsletter.requeue_failed(uuid)    to service_role;
grant execute on function newsletter.audience_count()        to service_role;
