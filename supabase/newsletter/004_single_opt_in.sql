-- Wonder Cabinet newsletter — 004: single opt-in (decided 8 Dec 2026).
-- Signing up makes the subscriber active straight away; they get a welcome
-- email that says "Didn't sign up? Unsubscribe here." No confirmation step.
--
-- newsletter.subscribe result: welcome | already | throttled | blocked | invalid
--   welcome  → new, or re-subscribing after unsubscribing; send the welcome email
--              (also returns id, unsubscribe_token, lang, email)
--   throttled → re-subscribed within 10 minutes of the last welcome email: made
--              active again, but no second email (stops someone flooding an inbox)
-- confirm_sent_at now records when the last welcome email was triggered.
-- newsletter.confirm stays, so any confirmation links already sent still work.

create or replace function newsletter.subscribe(
  p_email text, p_lang text default 'en', p_source text default null)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_lang  text := case when p_lang = 'ar' then 'ar' else 'en' end;
  v_row   newsletter.subscribers;
begin
  if length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('result', 'invalid');
  end if;

  select * into v_row from newsletter.subscribers where email = v_email for update;

  if not found then
    insert into newsletter.subscribers (email, lang, source, status, confirmed_at, confirm_sent_at)
    values (v_email, v_lang, left(p_source, 64), 'active', now(), now())
    on conflict (email) do nothing
    returning * into v_row;
    if not found then
      return jsonb_build_object('result', 'throttled');
    end if;
  else
    if v_row.status = 'active' then
      return jsonb_build_object('result', 'already');
    elsif v_row.status in ('bounced','complained') then
      return jsonb_build_object('result', 'blocked');
    end if;

    -- pending (from the old double opt-in) or unsubscribed → active again.
    -- Always re-activate; only the welcome email is held back if one went out
    -- in the last 10 minutes.
    if v_row.confirm_sent_at is not null
       and v_row.confirm_sent_at > now() - interval '10 minutes' then
      update newsletter.subscribers
         set status = 'active', lang = v_lang, confirmed_at = now(),
             confirm_token = null, unsubscribed_at = null
       where id = v_row.id;
      return jsonb_build_object('result', 'throttled');
    end if;

    update newsletter.subscribers
       set status = 'active', lang = v_lang, confirmed_at = now(), confirm_sent_at = now(),
           confirm_token = null, unsubscribed_at = null,
           source = coalesce(source, left(p_source, 64))
     where id = v_row.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'result','welcome', 'id', v_row.id,
    'unsubscribe_token', v_row.unsubscribe_token,
    'lang', v_row.lang, 'email', v_row.email::text);
end $$;

revoke all on function newsletter.subscribe(text,text,text) from public, anon, authenticated;
grant execute on function newsletter.subscribe(text,text,text) to service_role;

-- people who signed up under double opt-in and are still waiting: make them active
update newsletter.subscribers
   set status = 'active', confirmed_at = coalesce(confirmed_at, now()), confirm_token = null
 where status = 'pending';

alter table newsletter.sends drop constraint if exists sends_kind_check;
alter table newsletter.sends add constraint sends_kind_check
  check (kind in ('issue','welcome','confirm','reconfirm','test'));
