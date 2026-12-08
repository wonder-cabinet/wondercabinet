# Newsletter database

Supabase project **wonder-cabinet** (ref `jernaxqwkwoqwxvzgoxz`, Frankfurt / eu-central-1).
This project is Wonder Cabinet's shared database; each system gets its own Postgres
schema. The newsletter lives in schema **`newsletter`** (service role only, RLS on, no policies).

Migrations, applied in order (already applied to the live project):

1. `001_schema.sql` — tables `subscribers`, `issues`, `sends` + functions (first created in `public`)
2. `002_move_to_newsletter_schema.sql` — moves everything into `newsletter`, renames functions
3. `003_subscribe_returns_ids.sql` — `subscribe` also returns `id` and `unsubscribe_token`
4. `004_single_opt_in.sql` — single opt-in: sign-up is active at once + welcome email ("Didn't sign up? Unsubscribe here")

Functions (called from `api/news.mjs` via `lib/news-db.mjs`):

| function | returns `result` |
|---|---|
| `newsletter.subscribe(p_email, p_lang, p_source)` | `welcome` (+ id, unsubscribe_token, lang, email; send the welcome email) · `already` · `throttled` (re-subscribed within 10 min: active again, no second email) · `blocked` · `invalid` |
| `newsletter.confirm(p_token)` | only for older double opt-in links: `confirmed` · `already` · `expired` · `blocked` · `invalid` |
| `newsletter.unsubscribe(p_token)` | `unsubscribed` (idempotent) · `invalid` |

The `newsletter` schema must be listed in Supabase → Project Settings → Data API →
Exposed schemas (done 8 Dec 2026).

## Vercel env vars

| var | value |
|---|---|
| `NEWS_SUPABASE_URL` | `https://jernaxqwkwoqwxvzgoxz.supabase.co` |
| `NEWS_SUPABASE_SERVICE_KEY` | secret key `sb_secret_…` from Supabase → Project Settings → API Keys → Secret keys (sensitive). A legacy service_role JWT also works until Supabase retires it. |
| `NEWS_MAIL_PROVIDER` | `log` (default, sends nothing) · `ses` · `resend` |
| `NEWS_FROM` | `Wonder Cabinet <news@wondercabinet.space>` |
| `NEWS_SITE_URL` | optional; defaults to the host the request came in on |
| `AWS_SES_REGION`, `AWS_SES_ACCESS_KEY_ID`, `AWS_SES_SECRET_ACCESS_KEY`, `AWS_SES_CONFIG_SET` | for `ses` |
| `RESEND_API_KEY` | for `resend` |
