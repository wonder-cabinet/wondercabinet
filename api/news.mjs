// Newsletter subscription endpoint — the one Vercel function for public
// newsletter traffic (Hobby plan caps the project at 12 functions).
//
//   POST /api/news                 {p_email, p_lang, p_source}  → {ok:true}
//        Footer signup. Single opt-in: the address is subscribed straight away
//        and gets a welcome email with "Didn't sign up? Unsubscribe here".
//        Always answers {ok:true} whether the address is new, already
//        subscribed, throttled or blocked, so the endpoint can't be used to
//        find out who is on the list.
//   GET  /api/news?a=confirm&t=…   older double opt-in links (Dec 2026); still work
//   GET  /api/news?a=unsub&t=…     shows an "Unsubscribe?" page with a button
//        (a button, not an instant unsubscribe, because mail scanners open links)
//   POST /api/news?a=unsub&t=…     unsubscribes. Also the RFC 8058 one-click
//        target named in the List-Unsubscribe-Post header.
//   POST /api/news?a=send          admin only (Authorization: Bearer NEWS_ADMIN_TOKEN):
//        preview / test-send / send an issue. See sendIssue() below and
//        scripts/news-send.mjs, which is the way to call it.
//   POST /api/news?a=admin         admin only: lists, subscribers, import (lib/news-admin.mjs),
//        used by the /news-admin page. Never sends email.
//   GET  /api/news?a=o&s=<id>.<sig>  open tracking: a 1×1 GIF in each issue email;
//        records the open on that send row (signature = HMAC of the id, so the
//        address can't be guessed or edited). Always answers with the image.
//   POST /api/news?a=ses           Amazon SNS → SES bounces and complaints
//        (signature-checked; only NEWS_SNS_TOPIC_ARN). Hard bounces and spam
//        complaints take the subscriber off the list. See lib/news-sns.mjs.
//
// Data: Supabase project `wonder-cabinet`, schema `newsletter`
// (functions subscribe / confirm / unsubscribe — see supabase/newsletter/).
// Mail: lib/news-mail.mjs (NEWS_MAIL_PROVIDER=log|ses|resend; default log).

import { timingSafeEqual, createHmac } from "node:crypto";
import { rpc, insert, select } from "../lib/news-db.mjs";
import { sendMail, sendMany, mailProvider, sendRate } from "../lib/news-mail.mjs";
import { welcomeEmail, issueEmail, page } from "../lib/news-templates.mjs";
import { verifySns, confirmSubscription, sesFeedback } from "../lib/news-sns.mjs";
import { adminOp } from "../lib/news-admin.mjs";

export const config = { maxDuration: 60 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function siteUrl(req) {
  if (process.env.NEWS_SITE_URL) return process.env.NEWS_SITE_URL.replace(/\/+$/, "");
  const host = req.headers["x-forwarded-host"] || req.headers.host || "wondercabinet.space";
  return `https://${String(host).split(",")[0].trim()}`;
}

function parseBody(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === "object" && !Buffer.isBuffer(b)) return b;
  const s = Buffer.isBuffer(b) ? b.toString("utf8") : String(b);
  try { return JSON.parse(s); } catch {}
  return Object.fromEntries(new URLSearchParams(s));
}

function sendPage(res, status, html) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex");
  res.status(status).send(html);
}

async function subscribe(req, res) {
  const body = parseBody(req);
  // Honeypot: the footer has a hidden "website" field people never fill in.
  if (body.website) return res.status(200).json({ ok: true });

  const lang = body.p_lang === "ar" ? "ar" : "en";
  let r;
  try {
    r = await rpc("subscribe", {
      p_email: String(body.p_email || "").slice(0, 320),
      p_lang: lang,
      p_source: body.p_source ? String(body.p_source).slice(0, 64) : null,
    });
  } catch (err) {
    console.error("[news] subscribe failed", err);
    return res.status(500).json({ ok: false });
  }

  if (r && r.result === "welcome") {
    const unsubUrl = `${siteUrl(req)}/api/news?a=unsub&t=${r.unsubscribe_token}&l=${r.lang}`;
    const mail = welcomeEmail({ lang: r.lang, unsubUrl });
    const row = { kind: "welcome", subscriber_id: r.id, to_email: r.email };
    try {
      const sent = await sendMail({
        to: r.email,
        ...mail,
        headers: {
          "List-Unsubscribe": `<${unsubUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      });
      Object.assign(row, { status: "sent", provider: sent.provider, provider_message_id: sent.id, attempts: 1, sent_at: new Date().toISOString() });
    } catch (err) {
      // Still answer ok: the person is subscribed either way; the failed
      // welcome email is kept in `sends`.
      console.error("[news] welcome email failed", err);
      Object.assign(row, { status: "failed", attempts: 1, error: String(err.message || err).slice(0, 500) });
    }
    try { await insert("sends", row); } catch (err) { console.error("[news] logging send failed", err); }
  }

  return res.status(200).json({ ok: true });
}

async function confirm(req, res, token) {
  try {
    const r = await rpc("confirm", { p_token: token });
    const key = ["confirmed", "already", "expired", "blocked"].includes(r.result) ? r.result : "invalid";
    return sendPage(res, key === "invalid" ? 404 : 200, page({ key, lang: r.lang || "both" }));
  } catch (err) {
    console.error("[news] confirm failed", err);
    return sendPage(res, 500, page({ key: "error", lang: "both" }));
  }
}

function unsubAsk(req, res, token, lang) {
  return sendPage(res, 200, page({
    key: "unsubAsk",
    lang,
    form: { action: `/api/news?a=unsub&t=${token}` + (lang !== "both" ? `&l=${lang}` : "") },
  }));
}

async function unsubscribe(req, res, token) {
  try {
    const r = await rpc("unsubscribe", { p_token: token });
    if (r.result !== "unsubscribed") return sendPage(res, 404, page({ key: "invalid", lang: "both" }));
    return sendPage(res, 200, page({ key: "unsubscribed", lang: r.lang || "both" }));
  } catch (err) {
    console.error("[news] unsubscribe failed", err);
    return sendPage(res, 500, page({ key: "error", lang: "both" }));
  }
}

// ── admin: sending an issue ─────────────────────────────────────────────
// Body { issue: <uuid>, mode, … }
//   mode "preview" { lang }          → { subject, html, text } (sends nothing)
//   mode "status"                    → { issue, audience, progress }
//   mode "test"    { to: [..≤5], lang: "en"|"ar"|"both" } → sends the issue to those
//                  addresses only (logged in `sends` as kind 'test')
//   mode "send"    { confirm: <same uuid> } → queues every active subscriber
//                  (first call only), then sends batches for ~45 s and returns
//                  progress. Call again until progress.remaining is 0.
//   mode "retry"   { confirm: <same uuid> } → puts failed rows back in the queue, then as "send"
//   mode "resolve" { confirm: <same uuid>, action: "mark_sent"|"resend", ids?: [send ids] }
//                  → decides what to do with 'unknown' rows (a send that was cut off
//                  before its result was saved; see supabase/newsletter/008_safe_resume.sql)
//
// Sending works in small chunks and saves each chunk's results straight away, and
// stops starting new chunks well before Vercel's 60 s limit. If a request is still
// killed, at most one chunk is left without a result; those rows become 'unknown'
// and are never re-sent unless the admin chooses to.
const SEND_BUDGET_MS = 35_000;   // stop starting new chunks after this
const CHUNK_SECONDS = 5;         // each chunk is ~5 s of sending at the configured rate

function isAdmin(req) {
  const want = process.env.NEWS_ADMIN_TOKEN || "";
  const got = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (want.length < 24 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

// ── open tracking ───────────────────────────────────────────────────────
const openSig = (id) => createHmac("sha256", `${process.env.NEWS_ADMIN_TOKEN || ""}:open`).update(String(id)).digest("base64url").slice(0, 16);
const openPixel = (base, sendId) =>
  `<img src="${base}/api/news?a=o&amp;s=${sendId}.${openSig(sendId)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;" />`;
const withPixel = (html, base, sendId) => html.replace(/<\/body>/i, `${openPixel(base, sendId)}</body>`);
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

async function trackOpen(req, res) {
  const [id, sig] = String((req.query || {}).s || "").split(".");
  const want = /^\d{1,15}$/.test(id) ? Buffer.from(openSig(id)) : null;
  const got = Buffer.from(String(sig || ""));
  if (want && got.length === want.length && timingSafeEqual(got, want)) {
    try { await rpc("record_open", { p_send_id: Number(id) }); } catch (err) { console.error("[news] record_open failed", err.message); }
  }
  res.setHeader("Content-Type", "image/gif");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  return res.status(200).send(GIF);
}

const unsubLink = (base, token, lang) => `${base}/api/news?a=unsub&t=${token}&l=${lang}`;
const listHeaders = (unsubUrl) => ({
  "List-Unsubscribe": `<${unsubUrl}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

async function sendIssue(req, res) {
  if (!isAdmin(req)) return res.status(401).json({ error: "Unauthorized" });
  const body = parseBody(req);
  const id = String(body.issue || "");
  if (!UUID.test(id)) return res.status(400).json({ error: "issue must be an issue id" });
  const [issue] = await select("issues", `id=eq.${id}&select=*`);
  if (!issue) return res.status(404).json({ error: "No such issue" });
  const base = siteUrl(req);
  const mode = body.mode;

  if (mode === "preview") {
    const mail = issueEmail({ issue, lang: body.lang, unsubUrl: unsubLink(base, "00000000-0000-0000-0000-000000000000", body.lang === "ar" ? "ar" : "en") });
    return res.status(200).json(mail);
  }

  if (mode === "status") {
    const [audience, progress] = await Promise.all([rpc("issue_audience", { p_issue_id: id }), rpc("issue_progress", { p_issue_id: id })]);
    return res.status(200).json({ issue: { id, title: issue.title, status: issue.status, sent_at: issue.sent_at }, provider: mailProvider(), audience, progress });
  }

  if (mode === "test") {
    const to = (Array.isArray(body.to) ? body.to : [body.to]).map((x) => String(x || "").trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (!to.length || to.length > 5) return res.status(400).json({ error: "to: 1 to 5 addresses" });
    const langs = body.lang === "both" ? ["en", "ar"] : [body.lang === "ar" ? "ar" : "en"];
    const msgs = [];
    for (const addr of to) for (const l of langs) {
      const unsubUrl = unsubLink(base, "00000000-0000-0000-0000-000000000000", l);
      const mail = issueEmail({ issue, lang: l, unsubUrl });
      msgs.push({ to: addr, subject: `[TEST ${mail.lang.toUpperCase()}] ${mail.subject}`, html: mail.html, text: mail.text, headers: listHeaders(unsubUrl) });
    }
    const results = await sendMany(msgs);
    const rows = results.map((r, i) => ({
      kind: "test", issue_id: id, to_email: msgs[i].to, attempts: 1,
      status: r.ok ? "sent" : "failed", provider: r.provider || mailProvider(),
      provider_message_id: r.id || null, error: r.ok ? null : r.error,
      sent_at: r.ok ? new Date().toISOString() : null,
    }));
    try { await insert("sends", rows); } catch (err) { console.error("[news] logging test sends failed", err); }
    return res.status(200).json({ provider: mailProvider(), results: results.map((r, i) => ({ to: msgs[i].to, subject: msgs[i].subject, ...r })) });
  }

  if (mode === "send" || mode === "retry") {
    if (body.confirm !== id) return res.status(400).json({ error: "confirm must repeat the issue id" });
    if (mailProvider() === "log") return res.status(409).json({ error: "NEWS_MAIL_PROVIDER is 'log': set it to 'ses' before sending to subscribers" });
    if (issue.status === "cancelled") return res.status(409).json({ error: "Issue is cancelled" });

    if (mode === "retry") await rpc("requeue_failed", { p_issue_id: id });
    if (issue.status === "draft" || issue.status === "scheduled") await rpc("queue_issue", { p_issue_id: id });
    else if (issue.status === "sent" && mode === "send") {
      return res.status(200).json({ progress: await rpc("issue_progress", { p_issue_id: id }) });
    }

    const started = Date.now();
    const rate = sendRate();
    const chunk = Math.max(1, Math.min(50, Math.floor(rate * CHUNK_SECONDS)));
    let sent = 0, failed = 0;
    while (Date.now() - started < SEND_BUDGET_MS) {
      const rows = await rpc("claim_sends", { p_issue_id: id, p_limit: chunk });
      if (!rows.length) break;
      const msgs = rows.map((r) => {
        const unsubUrl = unsubLink(base, r.unsubscribe_token, r.lang);
        const mail = issueEmail({ issue, lang: r.lang, unsubUrl });
        return { to: r.email, subject: mail.subject, html: withPixel(mail.html, base, r.send_id), text: mail.text, headers: listHeaders(unsubUrl) };
      });
      const results = await sendMany(msgs);
      results.forEach((r) => (r.ok ? sent++ : failed++));
      await rpc("finish_sends", {
        p_results: results.map((r, i) => ({ send_id: rows[i].send_id, ok: r.ok, provider: r.provider || mailProvider(), id: r.id || null, error: r.error || null })),
      });
    }
    const progress = await rpc("issue_progress", { p_issue_id: id });
    return res.status(200).json({ this_call: { sent, failed }, progress });
  }

  if (mode === "resolve") {
    if (body.confirm !== id) return res.status(400).json({ error: "confirm must repeat the issue id" });
    if (!["mark_sent", "resend"].includes(body.action)) return res.status(400).json({ error: "action must be mark_sent or resend" });
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 10000) : null;
    const changed = await rpc("resolve_unknown", { p_issue_id: id, p_action: body.action, p_ids: ids && ids.length ? ids : null });
    return res.status(200).json({ changed, progress: await rpc("issue_progress", { p_issue_id: id }) });
  }

  return res.status(400).json({ error: "mode must be preview, status, test, send, retry or resolve" });
}

// ── SES feedback through SNS ────────────────────────────────────────────
async function sesWebhook(req, res) {
  const m = parseBody(req);
  try {
    await verifySns(m);
  } catch (err) {
    console.error("[news] SNS rejected:", err.message);
    return res.status(403).json({ error: "Forbidden" });
  }
  try {
    if (m.Type === "SubscriptionConfirmation") {
      await confirmSubscription(m);
      console.log("[news] SNS subscription confirmed", m.TopicArn);
    } else if (m.Type === "Notification") {
      const fb = sesFeedback(m.Message);
      if (fb) {
        const r = await rpc("record_feedback", fb);
        console.log(`[news] SES ${fb.p_kind} ${fb.p_bounce_type || ""} → ${JSON.stringify(r)}`);
      }
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    // non-2xx makes SNS retry later
    console.error("[news] SES feedback failed", err);
    return res.status(500).json({ ok: false });
  }
}

export default async function handler(req, res) {
  const q = req.query || {};
  const action = q.a;
  const token = typeof q.t === "string" ? q.t : "";
  const lang = q.l === "ar" || q.l === "en" ? q.l : "both";

  if (!action) {
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    return subscribe(req, res);
  }

  if (action === "o") return trackOpen(req, res);

  if (action === "ses") {
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    return sesWebhook(req, res);
  }

  if (action === "admin") {
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    if (!isAdmin(req)) return res.status(401).json({ error: "Unauthorized" });
    try {
      const r = await adminOp(parseBody(req));
      return res.status(r.status).json(r.json);
    } catch (err) {
      console.error("[news] admin failed", err);
      return res.status(500).json({ error: String(err.message || err).slice(0, 300) });
    }
  }

  if (action === "send") {
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    try { return await sendIssue(req, res); } catch (err) {
      console.error("[news] send failed", err);
      return res.status(500).json({ error: String(err.message || err).slice(0, 300) });
    }
  }

  if (action !== "confirm" && action !== "unsub") return res.status(400).json({ error: "Unknown action" });
  if (!UUID.test(token)) return sendPage(res, 404, page({ key: "invalid", lang: "both" }));

  if (action === "confirm") {
    if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
    return confirm(req, res, token);
  }
  if (req.method === "GET") return unsubAsk(req, res, token, lang);
  if (req.method === "POST") return unsubscribe(req, res, token);
  return res.status(405).json({ error: "Method not allowed" });
}
