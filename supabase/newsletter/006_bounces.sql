-- Wonder Cabinet newsletter — 006: bounces and complaints from Amazon SES.
-- api/news.mjs?a=ses receives SES events through SNS and calls:
--
--   record_feedback(p_kind, p_message_id, p_emails, p_bounce_type, p_reason)
--     p_kind 'bounce'    + p_bounce_type 'Permanent' → subscriber 'bounced' (no more mail)
--     p_kind 'bounce'    + 'Transient' / 'Undetermined' → only noted on the send row
--     p_kind 'complaint' → subscriber 'complained' (marked as spam: no more mail)
--   The matching sends row (by SES message id) gets status 'bounced' / 'complained'.
--   returns { subscribers: <rows changed>, sends: <rows changed> }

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
  if p_kind not in ('bounce', 'complaint') then
    return jsonb_build_object('result', 'invalid');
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

revoke all on function newsletter.record_feedback(text, text, text[], text, text) from public, anon, authenticated;
grant execute on function newsletter.record_feedback(text, text, text[], text, text) to service_role;
