-- Wonder Cabinet newsletter — 009: open tracking.
-- Each issue email carries a 1×1 image whose address names its send row
-- (signed, see api/news.mjs?a=o). Loading it records the open here.
-- Opens undercount (many apps block images until asked) and can overcount
-- (Apple Mail Privacy Protection loads images for the reader in advance).

alter table newsletter.sends add column if not exists opened_at      timestamptz;
alter table newsletter.sends add column if not exists last_opened_at timestamptz;
alter table newsletter.sends add column if not exists open_count     int not null default 0;

create or replace function newsletter.record_open(p_send_id bigint)
returns void language sql security definer
set search_path = newsletter, extensions, pg_temp
as $$
  update newsletter.sends
     set opened_at = coalesce(opened_at, now()), last_opened_at = now(), open_count = open_count + 1
   where id = p_send_id and kind = 'issue';
$$;

revoke all on function newsletter.record_open(bigint) from public, anon, authenticated;
grant execute on function newsletter.record_open(bigint) to service_role;
