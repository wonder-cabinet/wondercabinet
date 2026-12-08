-- Wonder Cabinet newsletter — 003: newsletter.subscribe also returns the
-- subscriber id and unsubscribe_token on 'confirm', so api/news.mjs can log the
-- confirmation send against the subscriber and put List-Unsubscribe headers on it.
-- Applied 8 Dec 2026 as migration newsletter_003_subscribe_returns_ids.

create or replace function newsletter.subscribe(
  p_email text, p_lang text default 'en', p_source text default null)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_lang  text := case when p_lang = 'ar' then 'ar' else 'en' end;
  v_row   newsletter.subscribers;
  v_token uuid := gen_random_uuid();
begin
  if length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('result', 'invalid');
  end if;

  select * into v_row from newsletter.subscribers where email = v_email for update;

  if not found then
    insert into newsletter.subscribers (email, lang, source, confirm_token, confirm_sent_at)
    values (v_email, v_lang, left(p_source, 64), v_token, now())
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
    elsif v_row.confirm_sent_at is not null
          and v_row.confirm_sent_at > now() - interval '10 minutes' then
      return jsonb_build_object('result', 'throttled');
    end if;

    update newsletter.subscribers
       set status = 'pending', lang = v_lang, confirm_token = v_token,
           confirm_sent_at = now(), source = coalesce(source, left(p_source, 64))
     where id = v_row.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'result','confirm', 'id', v_row.id, 'token', v_token,
    'unsubscribe_token', v_row.unsubscribe_token,
    'lang', v_row.lang, 'email', v_row.email::text);
end $$;

revoke all on function newsletter.subscribe(text,text,text) from public, anon, authenticated;
grant execute on function newsletter.subscribe(text,text,text) to service_role;
