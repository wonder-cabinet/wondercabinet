// Newsletter subscription endpoint — the one Vercel function for public
// newsletter traffic (Hobby plan caps the project at 12 functions).
//
//   POST /api/news                 {p_email, p_lang, p_source}  → {ok:true}
//        Footer signup. Always answers {ok:true} whether the address is new,
//        already subscribed, throttled or blocked, so the endpoint can't be
//        used to find out who is on the list. New/pending/unsubscribed
//        addresses get a confirmation email (double opt-in).
//   GET  /api/news?a=confirm&t=…   confirms, shows a bilingual landing page
//   GET  /api/news?a=unsub&t=…     shows an "Unsubscribe?" page with a button
//        (a button, not an instant unsubscribe, because mail scanners open links)
//   POST /api/news?a=unsub&t=…     unsubscribes. Also the RFC 8058 one-click
//        target named in the List-Unsubscribe-Post header.
//
// Data: Supabase project `wonder-cabinet`, schema `newsletter`
// (functions subscribe / confirm / unsubscribe — see supabase/newsletter/).
// Mail: lib/news-mail.mjs (NEWS_MAIL_PROVIDER=log|ses|resend; default log).

import { rpc, insert } from "../lib/news-db.mjs";
import { sendMail } from "../lib/news-mail.mjs";
import { confirmEmail, page } from "../lib/news-templates.mjs";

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

  if (r && r.result === "confirm") {
    const base = siteUrl(req);
    const confirmUrl = `${base}/api/news?a=confirm&t=${r.token}`;
    const unsubUrl = `${base}/api/news?a=unsub&t=${r.unsubscribe_token}&l=${r.lang}`;
    const mail = confirmEmail({ lang: r.lang, confirmUrl, unsubUrl });
    const row = { kind: "confirm", subscriber_id: r.id, to_email: r.email };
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
      // Still answer ok (see header comment); the failure is kept in `sends`
      // and the person can sign up again after the 10-minute throttle.
      console.error("[news] confirmation email failed", err);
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

export default async function handler(req, res) {
  const q = req.query || {};
  const action = q.a;
  const token = typeof q.t === "string" ? q.t : "";
  const lang = q.l === "ar" || q.l === "en" ? q.l : "both";

  if (!action) {
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    return subscribe(req, res);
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
