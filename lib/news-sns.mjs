// Amazon SNS message checks for the SES bounce/complaint webhook (api/news.mjs?a=ses).
// No AWS SDK: verifies the SNS signature with node:crypto against the signing
// certificate, which must come from an sns.<region>.amazonaws.com HTTPS URL.
//
// Env: NEWS_SNS_TOPIC_ARN — the only topic accepted (arn:aws:sns:eu-central-1:…:…)

import { createVerify } from "node:crypto";

const CERT_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
const certCache = new Map();

function awsUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && CERT_HOST.test(url.hostname) ? url : null;
  } catch { return null; }
}

function stringToSign(m) {
  const keys = m.Type === "Notification"
    ? ["Message", "MessageId", ...(m.Subject != null ? ["Subject"] : []), "Timestamp", "TopicArn", "Type"]
    : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  return keys.map((k) => `${k}\n${m[k]}\n`).join("");
}

async function cert(url) {
  if (certCache.has(url.href)) return certCache.get(url.href);
  const res = await fetch(url.href);
  if (!res.ok) throw new Error(`SNS cert HTTP ${res.status}`);
  const pem = await res.text();
  certCache.set(url.href, pem);
  return pem;
}

// Throws unless `m` is a genuine SNS message from the configured topic.
export async function verifySns(m) {
  const topic = process.env.NEWS_SNS_TOPIC_ARN;
  if (!topic) throw new Error("NEWS_SNS_TOPIC_ARN not set");
  if (!m || typeof m !== "object") throw new Error("not an SNS message");
  if (m.TopicArn !== topic) throw new Error("unexpected topic");
  const certUrl = awsUrl(m.SigningCertURL);
  if (!certUrl || !certUrl.pathname.endsWith(".pem")) throw new Error("bad SigningCertURL");
  const algo = m.SignatureVersion === "2" ? "RSA-SHA256" : m.SignatureVersion === "1" ? "RSA-SHA1" : null;
  if (!algo) throw new Error("unknown SignatureVersion");
  const v = createVerify(algo);
  v.update(stringToSign(m), "utf8");
  if (!v.verify(await cert(certUrl), m.Signature, "base64")) throw new Error("bad signature");
  // reject replays older than an hour
  const age = Date.now() - Date.parse(m.Timestamp);
  if (!(age < 3600_000)) throw new Error("stale message");
}

// Confirms the HTTPS subscription when SNS first connects to the webhook.
export async function confirmSubscription(m) {
  const url = awsUrl(m.SubscribeURL);
  if (!url) throw new Error("bad SubscribeURL");
  const res = await fetch(url.href);
  if (!res.ok) throw new Error(`SNS subscribe HTTP ${res.status}`);
}

// SES event (configuration-set event publishing uses eventType; identity
// notifications use notificationType) → arguments for newsletter.record_feedback
export function sesFeedback(msg) {
  const e = typeof msg === "string" ? JSON.parse(msg) : msg;
  const type = e.eventType || e.notificationType;
  const messageId = e.mail && e.mail.messageId ? e.mail.messageId : null;
  if (type === "Bounce" && e.bounce) {
    const rs = e.bounce.bouncedRecipients || [];
    return {
      p_kind: "bounce",
      p_message_id: messageId,
      p_emails: rs.map((r) => r.emailAddress).filter(Boolean),
      p_bounce_type: e.bounce.bounceType || null,
      p_reason: [e.bounce.bounceSubType, rs[0] && rs[0].diagnosticCode].filter(Boolean).join(": ").slice(0, 500) || null,
    };
  }
  if (type === "Complaint" && e.complaint) {
    return {
      p_kind: "complaint",
      p_message_id: messageId,
      p_emails: (e.complaint.complainedRecipients || []).map((r) => r.emailAddress).filter(Boolean),
      p_bounce_type: null,
      p_reason: e.complaint.complaintFeedbackType || null,
    };
  }
  if (type === "Delivery" && messageId) {
    return { p_kind: "delivery", p_message_id: messageId, p_emails: null, p_bounce_type: null, p_reason: null };
  }
  return null; // Send, Open, Click… ignored (opens and clicks are tracked by the site itself)
}
