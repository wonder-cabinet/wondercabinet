-- Wonder Cabinet — move the newsletter out of `public` into its own `newsletter` schema,
-- so the `wonder-cabinet` Supabase project can host other systems too.
-- Functions are renamed without the news_ prefix (the schema is the namespace now):
--   newsletter.subscribe / newsletter.confirm / newsletter.unsubscribe
-- Only service_role gets access. The schema must also be added to
-- Dashboard → Project Settings → Data API → Exposed schemas, and API calls must send
-- `Content-Profile: newsletter` (POST/rpc) or `Accept-Profile: newsletter` (GET).

create schema if not exists newsletter;
revoke all on schema newsletter from public, anon, authenticated;
grant usage on schema newsletter to service_role;

-- old functions reference public.* in their bodies → drop and recreate
drop function if exists public.news_subscribe(text,text,text);
drop function if exists public.news_confirm(uuid);
drop function if exists public.news_unsubscribe(uuid);

alter table public.subscribers set schema newsletter;
alter table public.issues      set schema newsletter;
alter table public.sends       set schema newsletter;
alter function public.news_touch_updated_at() set schema newsletter;
alter function newsletter.news_touch_updated_at() rename to touch_updated_at;
alter function newsletter.touch_updated_at() set search_path = newsletter, pg_temp;

-- ── subscribe ─────────────────────────────────────────────────────────────
-- result: confirm | already | throttled | blocked | invalid  (token only on confirm)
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
    on conflict (email) do nothing;
    if not found then
      return jsonb_build_object('result', 'throttled');
    end if;
    return jsonb_build_object('result','confirm','token',v_token,'lang',v_lang,'email',v_email);
  end if;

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
   where id = v_row.id;
  return jsonb_build_object('result','confirm','token',v_token,'lang',v_lang,'email',v_email);
end $$;

-- ── confirm ── result: confirmed | already | expired | blocked | invalid (14 days)
create or replace function newsletter.confirm(p_token uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_row newsletter.subscribers;
begin
  if p_token is null then return jsonb_build_object('result','invalid'); end if;
  select * into v_row from newsletter.subscribers where confirm_token = p_token for update;
  if not found then return jsonb_build_object('result','invalid'); end if;

  if v_row.status = 'active' then
    return jsonb_build_object('result','already','lang',v_row.lang);
  elsif v_row.status in ('bounced','complained') then
    return jsonb_build_object('result','blocked','lang',v_row.lang);
  elsif v_row.confirm_sent_at < now() - interval '14 days' then
    return jsonb_build_object('result','expired','lang',v_row.lang);
  end if;

  update newsletter.subscribers
     set status = 'active', confirmed_at = now(), unsubscribed_at = null
   where id = v_row.id;
  return jsonb_build_object('result','confirmed','lang',v_row.lang);
end $$;

-- ── unsubscribe ── idempotent; result: unsubscribed | invalid
create or replace function newsletter.unsubscribe(p_token uuid)
returns jsonb language plpgsql security definer
set search_path = newsletter, extensions, pg_temp
as $$
declare v_row newsletter.subscribers;
begin
  if p_token is null then return jsonb_build_object('result','invalid'); end if;
  select * into v_row from newsletter.subscribers where unsubscribe_token = p_token for update;
  if not found then return jsonb_build_object('result','invalid'); end if;

  if v_row.status in ('pending','active') then
    update newsletter.subscribers
       set status = 'unsubscribed', unsubscribed_at = now(), confirm_token = null
     where id = v_row.id;
  end if;
  return jsonb_build_object('result','unsubscribed','lang',v_row.lang);
end $$;

-- ── privileges: service_role only ─────────────────────────────────────────
revoke all on all tables    in schema newsletter from public, anon, authenticated;
revoke all on all sequences in schema newsletter from public, anon, authenticated;
revoke all on all functions in schema newsletter from public, anon, authenticated;
grant all on all tables    in schema newsletter to service_role;
grant all on all sequences in schema newsletter to service_role;
grant execute on function newsletter.subscribe(text,text,text) to service_role;
grant execute on function newsletter.confirm(uuid)             to service_role;
grant execute on function newsletter.unsubscribe(uuid)         to service_role;

-- future objects created by postgres in this schema: also service_role only
alter default privileges for role postgres in schema newsletter revoke all on tables    from public, anon, authenticated;
alter default privileges for role postgres in schema newsletter revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema newsletter revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema newsletter grant all on tables    to service_role;
alter default privileges for role postgres in schema newsletter grant all on sequences to service_role;
alter default privileges for role postgres in schema newsletter grant execute on functions to service_role;
