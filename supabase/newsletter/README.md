# Newsletter database

Supabase project **wonder-cabinet** (ref `jernaxqwkwoqwxvzgoxz`, Frankfurt / eu-central-1).
This project is Wonder Cabinet's shared database; each system gets its own Postgres
schema. The newsletter lives in schema **`newsletter`** (service role only, RLS on, no policies).

Migrations, applied in order (already applied to the live project):

1. `001_schema.sql` — tables `subscribers`, `issues`, `sends` + functions (first created in `public`)
2. `002_move_to_newsletter_schema.sql` — moves everything into `newsletter`, renames functions
3. `003_subscribe_returns_ids.sql` — `subscribe` also returns `id` and `unsubscribe_token`
4. `004_single_opt_in.sql` — single opt-in: sign-up is active at once + welcome email ("Didn't sign up? Unsubscribe here")
5. `005_issue_sending.sql` — sending issues: `queue_issue`, `claim_sends`, `finish_sends`, `issue_progress`, `requeue_failed`, `audience_count`
6. `006_bounces.sql` — `record_feedback`: SES hard bounces / spam complaints take the subscriber off the list
7. `007_lists_admin.sql` — lists (`lists`, `list_members`), subscriber `name`, `issues.list_id`, and the `admin_*` functions behind the admin page
8. `008_safe_resume.sql` — interrupted sends are safe: rows cut off mid-send become `unknown` and are never re-sent automatically; `resolve_unknown` lets the admin count them as sent or resend them
9. `009_opens.sql` — open tracking: `sends.opened_at / last_opened_at / open_count` and `record_open`
10. `010_multi_lists.sql` — one email to several lists: `issues.list_ids` (empty = everyone); people on more than one list get it once
11. `011_analytics.sql` — analytics: link clicks (`clicks`, `record_click`), unsubscribes per email (`record_unsub`), SES deliveries in `record_feedback`, `admin_analytics()`, `issue_links()`

Functions (called from `api/news.mjs` via `lib/news-db.mjs`):

| function | returns `result` |
|---|---|
| `newsletter.subscribe(p_email, p_lang, p_source)` | `welcome` (+ id, unsubscribe_token, lang, email; send the welcome email) · `already` · `throttled` (re-subscribed within 10 min: active again, no second email) · `blocked` · `invalid` |
| `newsletter.confirm(p_token)` | only for older double opt-in links: `confirmed` · `already` · `expired` · `blocked` · `invalid` |
| `newsletter.unsubscribe(p_token)` | `unsubscribed` (idempotent) · `invalid` |
| `newsletter.queue_issue(p_issue_id)` | `queued` (+ `added`) · `sent` · `cancelled` · `invalid`; issue → `sending` |
| `newsletter.claim_sends(p_issue_id, p_limit)` | up to 100 rows `[{send_id, email, lang, unsubscribe_token}]`, marked `sending` |
| `newsletter.finish_sends(p_results)` | rows updated; each result `{send_id, ok, provider, id, error}` |
| `newsletter.issue_progress(p_issue_id)` | `{issue_status, remaining, counts}`; marks the issue `sent` when nothing is left |
| `newsletter.requeue_failed(p_issue_id)` | failed rows (under 5 attempts) put back in the queue |
| `newsletter.audience_count()` | active subscribers `{total, en, ar}` |
| `newsletter.record_feedback(p_kind, p_message_id, p_emails, p_bounce_type, p_reason)` | `bounce` + `Permanent` → subscriber `bounced`; `complaint` → `complained`; soft bounces only noted on the send |

The `newsletter` schema must be listed in Supabase → Project Settings → Data API →
Exposed schemas (done 8 Dec 2026).

## Vercel env vars

| var | value |
|---|---|
| `NEWS_SUPABASE_URL` | `https://jernaxqwkwoqwxvzgoxz.supabase.co` |
| `NEWS_SUPABASE_SERVICE_KEY` | secret key `sb_secret_…` from Supabase → Project Settings → API Keys → Secret keys (sensitive). A legacy service_role JWT also works until Supabase retires it. |
| `NEWS_MAIL_PROVIDER` | `log` (default, sends nothing) · `ses` · `resend` |
| `NEWS_FROM` | `Wonder Cabinet <news@wondercabinet.space>` (default). Any address on the verified domain; no mailbox needed |
| `NEWS_REPLY_TO` | optional, where replies go (e.g. `office@wondercabinet.space`). Unset → replies go to `NEWS_FROM` |
| `NEWS_SITE_URL` | optional; defaults to the host the request came in on |
| `AWS_SES_REGION`, `AWS_SES_ACCESS_KEY_ID`, `AWS_SES_SECRET_ACCESS_KEY`, `AWS_SES_CONFIG_SET` | for `ses` |
| `RESEND_API_KEY` | for `resend` |
| `NEWS_ADMIN_TOKEN` | long random string (32+ chars); protects `/api/news?a=send` |
| `NEWS_SNS_TOPIC_ARN` | the SNS topic SES feedback comes from; the webhook rejects every other topic |
| `NEWS_SEND_RATE` | emails per second (default 10). Keep at or below the SES "maximum send rate" |

## Admin page

`https://www.wondercabinet.space/news-admin` (not linked anywhere, `noindex`). Log in with `NEWS_ADMIN_TOKEN`;
the token stays in that browser tab only. Calls `POST /api/news?a=admin` (`lib/news-admin.mjs`). Nothing on it sends email.

- **Overview**: counts per status, lists.
- **Subscribers**: search, filter by status / list, add to or remove from a list, unsubscribe, re-activate
  (never for bounced / complained), download CSV.
- **Lists**: create, rename, delete (deleting a list keeps its people subscribed).
- **Import**: CSV (comma or semicolon). Match columns, check first (changes nothing), then import with a consent tick.
  New addresses become active with no welcome email; anyone who unsubscribed, bounced or complained is never re-subscribed.

## Sending an issue

1. Write the issue as a row in `newsletter.issues` (subject, preheader, `body_en` / `body_ar`
   blocks; block types are listed above `issueEmail` in `lib/news-templates.mjs`).
   Subscribers get their own language; an issue with no Arabic body goes to everyone in English.
2. `NEWS_ADMIN_TOKEN=… node scripts/news-send.mjs preview <issue-id> en` → opens as a local HTML file.
3. `node scripts/news-send.mjs test <issue-id> you@example.com both` → real emails to you only.
4. `node scripts/news-send.mjs send <issue-id>` → shows the audience, asks you to type its size,
   then sends in batches (~45 s per call) until done. Safe to stop and run again: each subscriber
   gets an issue at most once. `retry` resends the ones that failed.

`send` refuses while `NEWS_MAIL_PROVIDER` is `log`.

## Amazon SES setup (chosen 9 Dec 2026)

1. SES console, region **eu-north-1** (Stockholm; the code follows `AWS_SES_REGION`) → Identities → Create identity → Domain `wondercabinet.space`,
   Easy DKIM (RSA 2048). Add the 3 DKIM CNAME records to DNS. Optionally set a custom MAIL FROM
   (`mail.wondercabinet.space`: one MX + one SPF TXT record) and a DMARC TXT record (`_dmarc`).
2. Account dashboard → **Request production access** (mail type: Marketing). Until then SES only
   sends to verified addresses, 200 a day.
3. IAM → user `wondercabinet-ses` with only `ses:SendEmail` + `ses:SendRawEmail` → access key.
4. Vercel env: `NEWS_MAIL_PROVIDER=ses`, `AWS_SES_REGION=eu-north-1`, `AWS_SES_ACCESS_KEY_ID`,
   `AWS_SES_SECRET_ACCESS_KEY`, `NEWS_ADMIN_TOKEN`, `NEWS_SEND_RATE`. Switching the provider to `ses`
   also makes the welcome email real.
5. Bounces and complaints (do this before the SendFox import):
   - SNS (eu-north-1) → create a Standard topic `wondercabinet-ses-feedback`.
   - SES → Configuration sets → create `wondercabinet-news` → Event destinations → add one:
     event types **Bounces**, **Complaints** and **Deliveries**, destination the SNS topic
     (deliveries fill the "Delivered" column in Analytics; SES's own open/click tracking isn't needed — the site tracks those itself).
   - Vercel env: `AWS_SES_CONFIG_SET=wondercabinet-news`, `NEWS_SNS_TOPIC_ARN=<the topic ARN>` (exactly this name: without it every SNS message is refused). Redeploy.
   - SNS → the topic → Create subscription → HTTPS → `https://www.wondercabinet.space/api/news?a=ses` (www: the bare domain redirects, and SNS doesn't follow redirects).
     The webhook confirms it by itself; the subscription shows "Confirmed" within a few seconds.
   - Test: `node scripts/news-send.mjs test <issue-id> bounce@simulator.amazonses.com en` should log
     "SES bounce Permanent" in the Vercel function log (the simulator address isn't a subscriber, so nothing changes).
