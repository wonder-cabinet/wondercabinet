-- Wonder Cabinet newsletter — schema 001
-- Rebuilt 8 Dec 2026 from the spec in claude/newsletter-system-handoff.md
-- (the original on branch `newsletter-subscription` was never pushed).
-- Access model: RLS on, no policies. Only the service role (Vercel function) touches this.

create extension if not exists citext with schema extensions;

-- ── helpers ───────────────────────────────────────────────────────────────
create or replace function public.news_touch_updated_at()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ── subscribers ───────────────────────────────────────────────────────────
create table public.subscribers (
  id                uuid primary key default gen_random_uuid(),
  email             extensions.citext not null unique,
  lang              text not null default 'en' check (lang in ('en','ar')),
  status            text not null default 'pending'
                    check (status in ('pending','active','unsubscribed','bounced','complained')),
  source            text,                       -- e.g. 'footer', 'import', 'event'
  confirm_token     uuid unique,
  confirm_sent_at   timestamptz,                -- drives the 10-min throttle and 14-day expiry
  confirmed_at      timestamptz,
  unsubscribe_token uuid not null unique default gen_random_uuid(),  -- permanent
  unsubscribed_at   timestamptz,
  bounced_at        timestamptz,
  bounce_type       text,                       -- 'Permanent' / 'Transient' (SES)
  bounce_reason     text,
  complained_at     timestamptz,
  imported_from     text,                       -- e.g. 'sendfox'
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index subscribers_status_idx on public.subscribers (status);
create trigger subscribers_touch before update on public.subscribers
  for each row execute function public.news_touch_updated_at();

-- ── issues ────────────────────────────────────────────────────────────────
create table public.issues (
  id            uuid primary key default gen_random_uuid(),
  title         text,                           -- internal label
  subject_en    text,
  subject_ar    text,
  preheader_en  text,
  preheader_ar  text,
  body_en       jsonb not null default '[]'::jsonb,
  body_ar       jsonb not null default '[]'::jsonb,
  events_from   date,                           -- "pull events from date range" (Sanity)
  events_to     date,
  status        text not null default 'draft'
                check (status in ('draft','scheduled','sending','sent','cancelled')),
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (events_to is null or events_from is null or events_to >= events_from)
);
create trigger issues_touch before update on public.issues
  for each row execute function public.news_touch_updated_at();

-- ── sends (one row per issue × recipient; also the batch queue) ───────────
create table public.sends (
  id                  bigint generated always as identity primary key,
  kind                text not null check (kind in ('issue','confirm','reconfirm','test')),
  issue_id            uuid references public.issues(id) on delete cascade,
  subscriber_id       uuid references public.subscribers(id) on delete cascade,
  to_email            extensions.citext,        -- for test sends to non-subscribers
  status              text not null default 'queued'
                      check (status in ('queued','sending','sent','failed','bounced','complained','skipped')),
  attempts            int not null default 0,
  provider            text,                     -- 'ses' | 'resend' | 'log'
  provider_message_id text,
  error               text,
  queued_at           timestamptz not null default now(),
  sent_at             timestamptz,
  check (kind <> 'issue' or (issue_id is not null and subscriber_id is not null)),
  check (subscriber_id is not null or to_email is not null)
);
-- an issue goes to each subscriber at most once
create unique index sends_issue_once on public.sends (issue_id, subscriber_id) where kind = 'issue';
create index sends_queue_idx on public.sends (queued_at) where status = 'queued';
create index sends_provider_msg_idx on public.sends (provider_message_id) where provider_message_id is not null;
create index sends_subscriber_idx on public.sends (subscriber_id);

-- ── lock down: RLS on, no policies, nothing for anon/authenticated ────────
alter table public.subscribers enable row level security;
alter table public.issues      enable row level security;
alter table public.sends       enable row level security;
revoke all on public.subscribers, public.issues, public.sends from anon, authenticated;

-- ── news_subscribe ────────────────────────────────────────────────────────
-- result: confirm | already | throttled | blocked | invalid
-- On 'confirm' the caller sends the confirmation email with `token`.
create or replace function public.news_subscribe(
  p_email text, p_lang text default 'en', p_source text default null)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_lang  text := case when p_lang = 'ar' then 'ar' else 'en' end;
  v_row   public.subscribers;
  v_token uuid := gen_random_uuid();
begin
  if length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('result', 'invalid');
  end if;

  select * into v_row from public.subscribers where email = v_email for update;

  if not found then
    insert into public.subscribers (email, lang, source, confirm_token, confirm_sent_at)
    values (v_email, v_lang, left(p_source, 64), v_token, now())
    on conflict (email) do nothing;
    if not found then  -- lost a race with a parallel request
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

  -- pending or unsubscribed → (re)send confirmation with a fresh token
  update public.subscribers
     set status = 'pending', lang = v_lang, confirm_token = v_token,
         confirm_sent_at = now(), source = coalesce(source, left(p_source, 64))
   where id = v_row.id;
  return jsonb_build_object('result','confirm','token',v_token,'lang',v_lang,'email',v_email);
end $$;

-- ── news_confirm ──────────────────────────────────────────────────────────
-- result: confirmed | already | expired | blocked | invalid   (token valid 14 days)
create or replace function public.news_confirm(p_token uuid)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare v_row public.subscribers;
begin
  if p_token is null then return jsonb_build_object('result','invalid'); end if;
  select * into v_row from public.subscribers where confirm_token = p_token for update;
  if not found then return jsonb_build_object('result','invalid'); end if;

  if v_row.status = 'active' then
    return jsonb_build_object('result','already','lang',v_row.lang);
  elsif v_row.status in ('bounced','complained') then
    return jsonb_build_object('result','blocked','lang',v_row.lang);
  elsif v_row.confirm_sent_at < now() - interval '14 days' then
    return jsonb_build_object('result','expired','lang',v_row.lang);
  end if;

  update public.subscribers
     set status = 'active', confirmed_at = now(), unsubscribed_at = null
   where id = v_row.id;
  return jsonb_build_object('result','confirmed','lang',v_row.lang);
end $$;

-- ── news_unsubscribe (idempotent; used by link + RFC 8058 one-click) ──────
-- result: unsubscribed | invalid
create or replace function public.news_unsubscribe(p_token uuid)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare v_row public.subscribers;
begin
  if p_token is null then return jsonb_build_object('result','invalid'); end if;
  select * into v_row from public.subscribers where unsubscribe_token = p_token for update;
  if not found then return jsonb_build_object('result','invalid'); end if;

  if v_row.status in ('pending','active') then
    update public.subscribers
       set status = 'unsubscribed', unsubscribed_at = now(), confirm_token = null
     where id = v_row.id;
  end if;
  return jsonb_build_object('result','unsubscribed','lang',v_row.lang);
end $$;

-- only the service role may call these
revoke all on function public.news_subscribe(text,text,text) from public, anon, authenticated;
revoke all on function public.news_confirm(uuid)             from public, anon, authenticated;
revoke all on function public.news_unsubscribe(uuid)         from public, anon, authenticated;
revoke all on function public.news_touch_updated_at()        from public, anon, authenticated;
grant execute on function public.news_subscribe(text,text,text) to service_role;
grant execute on function public.news_confirm(uuid)             to service_role;
grant execute on function public.news_unsubscribe(uuid)         to service_role;
