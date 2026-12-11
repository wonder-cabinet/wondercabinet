// Newsletter mail sender — one adapter so the provider can be swapped by env.
//
//   NEWS_MAIL_PROVIDER = log     (default) prints the email to the function log, sends nothing
//                      = ses     Amazon SES v2 over HTTPS, signed with SigV4 (no AWS SDK)
//                      = resend  Resend /emails API (not "broadcasts", which are priced per contact)
//   NEWS_FROM          e.g. "Wonder Cabinet <news@wondercabinet.space>" (any address on the
//                      SES-verified domain; it needs no mailbox)
//   NEWS_REPLY_TO      optional; where replies go, e.g. office@wondercabinet.space. Without it,
//                      replies go to the From address.
//   SES:    AWS_SES_REGION, AWS_SES_ACCESS_KEY_ID, AWS_SES_SECRET_ACCESS_KEY, AWS_SES_CONFIG_SET (optional)
//   Resend: RESEND_API_KEY
//
// Everything goes over HTTPS because Vercel functions (like most hosts) can't
// rely on outbound SMTP ports.
//
// sendMail({ to, subject, html, text, headers }) → { provider, id }
// sendMany([msg, …]) → [{ ok, provider, id } | { ok:false, error }] in the same order,
//   paced to NEWS_SEND_RATE emails per second (default 10; SES sandbox allows 1,
//   a new production SES account usually 14 — check "Sending quota" in the SES console).

import { createHash, createHmac, randomUUID } from "node:crypto";

export function mailProvider() {
  return (process.env.NEWS_MAIL_PROVIDER || "log").toLowerCase();
}

function fromAddress() {
  return process.env.NEWS_FROM || "Wonder Cabinet <news@wondercabinet.space>";
}

function replyTo() {
  return (process.env.NEWS_REPLY_TO || "").trim() || null;
}

export async function sendMail(msg) {
  const p = mailProvider();
  if (p === "ses") return sendSes(msg);
  if (p === "resend") return sendResend(msg);
  return sendLog(msg);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A provider call that hangs must not hold the whole send past the function limit.
const SEND_TIMEOUT_MS = 15_000;
function fetchWithTimeout(url, opts = {}) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
}

export function sendRate() {
  const n = Number(process.env.NEWS_SEND_RATE);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

// Sends one message per recipient (each has its own unsubscribe link and
// List-Unsubscribe header), at most `rate` started per second. One failure
// doesn't stop the rest; the caller records each outcome.
export async function sendMany(msgs, { rate = sendRate() } = {}) {
  const gap = 1000 / rate;
  const started = Date.now();
  const jobs = msgs.map(async (msg, i) => {
    const wait = started + i * gap - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      const r = await sendMail(msg);
      return { ok: true, ...r };
    } catch (err) {
      return { ok: false, error: String(err.message || err).slice(0, 500) };
    }
  });
  return Promise.all(jobs);
}

// ── log ──────────────────────────────────────────────────────────────────
async function sendLog({ to, subject, text, headers }) {
  const id = `log-${randomUUID()}`;
  console.log(
    `[news-mail:log] ${id}\nTo: ${to}\nFrom: ${fromAddress()}\nSubject: ${subject}\n` +
      Object.entries(headers || {}).map(([k, v]) => `${k}: ${v}`).join("\n") +
      `\n\n${text}\n[/news-mail:log]`
  );
  return { provider: "log", id };
}

// ── Resend ───────────────────────────────────────────────────────────────
async function sendResend({ to, subject, html, text, headers }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY not set");
  const res = await fetchWithTimeout("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: fromAddress(), to: [to], subject, html, text, headers: headers || {}, ...(replyTo() ? { reply_to: [replyTo()] } : {}) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return { provider: "resend", id: body.id || null };
}

// ── Amazon SES v2 (raw MIME, so List-Unsubscribe headers go through) ─────
function encodeWord(s) {
  // RFC 2047 for non-ASCII header values (Arabic subjects, display names)
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

function encodeFrom(addr) {
  const m = addr.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m && m[1] ? `${encodeWord(m[1].replace(/^"|"$/g, ""))} <${m[2]}>` : addr;
}

function b64lines(s) {
  return Buffer.from(s, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
}

export function buildMime({ from, to, subject, html, text, headers, replyTo }) {
  const boundary = `wc-${randomUUID()}`;
  const head = [
    `From: ${encodeFrom(from)}`,
    `To: ${to}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encodeWord(subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
    ...Object.entries(headers || {}).map(([k, v]) => `${k}: ${v}`),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  return [
    ...head,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(text || ""),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64lines(html || ""),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

const sha256hex = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (k, s) => createHmac("sha256", k).update(s, "utf8").digest();

export function signAws({ method, host, path, body, region, service, accessKeyId, secretAccessKey, now = new Date() }) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20261208T012345Z
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256hex(body);
  const canonical = [
    method, path, "",
    "content-type:application/json", `host:${host}`, `x-amz-date:${amzDate}`, "",
    "content-type;host;x-amz-date", payloadHash,
  ].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256hex(canonical)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign, "utf8").digest("hex");
  return {
    "Content-Type": "application/json",
    "X-Amz-Date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=content-type;host;x-amz-date, Signature=${signature}`,
  };
}

async function sendSes({ to, subject, html, text, headers }) {
  const region = process.env.AWS_SES_REGION || "eu-central-1";
  const accessKeyId = process.env.AWS_SES_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SES_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey) throw new Error("AWS_SES_ACCESS_KEY_ID / AWS_SES_SECRET_ACCESS_KEY not set");

  const from = fromAddress();
  const raw = buildMime({ from, to, subject, html, text, headers, replyTo: replyTo() });
  const payload = {
    FromEmailAddress: from,
    Destination: { ToAddresses: [to] },
    Content: { Raw: { Data: Buffer.from(raw, "utf8").toString("base64") } },
  };
  if (process.env.AWS_SES_CONFIG_SET) payload.ConfigurationSetName = process.env.AWS_SES_CONFIG_SET;

  const host = `email.${region}.amazonaws.com`;
  const path = "/v2/email/outbound-emails";
  const body = JSON.stringify(payload);
  const res = await fetchWithTimeout(`https://${host}${path}`, {
    method: "POST",
    headers: signAws({ method: "POST", host, path, body, region, service: "ses", accessKeyId, secretAccessKey }),
    body,
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`SES HTTP ${res.status}: ${JSON.stringify(out).slice(0, 300)}`);
  return { provider: "ses", id: out.MessageId || null };
}
