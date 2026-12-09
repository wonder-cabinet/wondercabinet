// Newsletter copy + markup: the welcome email and the small landing pages
// behind the unsubscribe (and older confirm) links. EN and AR.
// Colours follow the site: cream paper #f6f3ea, royal blue ink #1d24ff.

const BG = "#f6f3ea";
const INK = "#1d24ff";

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ── welcome email (single opt-in: sent right after someone signs up) ─────
const WELCOME = {
  en: {
    subject: "Welcome to Wonder Cabinet's newsletter",
    lead: "You're on the list.",
    body: "Thanks for signing up. You'll hear from Wonder Cabinet in Bethlehem now and then: events, residencies and what's on.",
    notMe: "Didn't sign up for this?",
    notMeLink: "Unsubscribe here",
    unsub: "Unsubscribe",
  },
  ar: {
    subject: "أهلاً بك في النشرة البريدية لمجلس العجب",
    lead: "تمت إضافتك إلى القائمة.",
    body: "شكراً لاشتراكك. ستصلك أخبار مجلس العجب في بيت لحم بين حين وآخر: الفعاليات والإقامات الفنية وما يجري لدينا.",
    notMe: "لم تشترك في هذه النشرة؟",
    notMeLink: "ألغِ الاشتراك من هنا",
    unsub: "إلغاء الاشتراك",
  },
};

export function welcomeEmail({ lang, unsubUrl }) {
  const t = WELCOME[lang === "ar" ? "ar" : "en"];
  const rtl = lang === "ar";
  const dir = rtl ? "rtl" : "ltr";
  const font = rtl ? "'Amiri','Noto Naskh Arabic','Geeza Pro',serif" : "Helvetica,Arial,sans-serif";
  const html = `<!DOCTYPE html>
<html lang="${rtl ? "ar" : "en"}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.subject)}</title></head>
<body style="margin:0;padding:0;background:${BG};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};"><tr><td align="center" style="padding:40px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;color:${INK};font-family:${font};font-size:16px;line-height:1.5;" dir="${dir}">
<tr><td style="padding-bottom:28px;border-bottom:1px solid ${INK};font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:.04em;text-transform:uppercase;">Wonder Cabinet · <span style="font-family:'Amiri','Noto Naskh Arabic',serif;text-transform:none;letter-spacing:0;font-size:16px;">مجلس العجب</span></td></tr>
<tr><td style="padding-top:28px;font-size:22px;">${esc(t.lead)}</td></tr>
<tr><td style="padding-top:12px;">${esc(t.body)}</td></tr>
<tr><td style="padding-top:28px;font-size:14px;">${esc(t.notMe)} <a href="${esc(unsubUrl)}" style="color:${INK};">${esc(t.notMeLink)}</a>.</td></tr>
<tr><td style="height:40px;line-height:40px;font-size:0;">&nbsp;</td></tr>
<tr><td style="padding-top:16px;border-top:1px solid ${INK};font-size:12px;font-family:Helvetica,Arial,sans-serif;">Karkafeh Street, Bethlehem, Palestine · <a href="https://wondercabinet.space" style="color:${INK};">wondercabinet.space</a> · <a href="${esc(unsubUrl)}" style="color:${INK};">${esc(t.unsub)}</a></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${t.lead}\n\n${t.body}\n\n${t.notMe} ${t.notMeLink}:\n${unsubUrl}\n\n—\nWonder Cabinet · مجلس العجب\nKarkafeh Street, Bethlehem, Palestine\nhttps://wondercabinet.space\n`;
  return { subject: t.subject, html, text };
}

// ── landing pages ────────────────────────────────────────────────────────
export const PAGES = {
  confirmed: {
    en: ["You're subscribed.", "Thank you. News from Wonder Cabinet will reach you now and then."],
    ar: ["تم اشتراكك.", "شكراً لك. ستصلك أخبار مجلس العجب بين حين وآخر."],
  },
  already: {
    en: ["You're already subscribed.", "Nothing more to do. Thank you."],
    ar: ["أنت مشترك بالفعل.", "لا حاجة لأي خطوة أخرى. شكراً لك."],
  },
  expired: {
    en: ["This link has expired.", "Sign up again from the footer of our website and we'll send you a new one."],
    ar: ["انتهت صلاحية هذا الرابط.", "اشترك مجدداً من أسفل موقعنا وسنرسل لك رابطاً جديداً."],
  },
  blocked: {
    en: ["We can't send to this address.", "If you think this is a mistake, write to office@wondercabinet.space."],
    ar: ["لا يمكننا الإرسال إلى هذا العنوان.", "إذا كان هذا خطأ، راسلنا على office@wondercabinet.space."],
  },
  invalid: {
    en: ["This link isn't valid.", "It may have been replaced by a newer one. Check the latest email from us, or sign up again from our website."],
    ar: ["هذا الرابط غير صالح.", "ربما استُبدل برابط أحدث. تحقّق من آخر رسالة منّا، أو اشترك مجدداً من موقعنا."],
  },
  unsubAsk: {
    en: ["Unsubscribe?", "You'll stop receiving Wonder Cabinet's newsletter.", "Unsubscribe"],
    ar: ["إلغاء الاشتراك؟", "لن تصلك النشرة البريدية لمجلس العجب بعد الآن.", "إلغاء الاشتراك"],
  },
  unsubscribed: {
    en: ["You've been unsubscribed.", "You won't receive the newsletter any more. Changed your mind? Sign up again from our website."],
    ar: ["تم إلغاء اشتراكك.", "لن تصلك النشرة بعد الآن. غيّرت رأيك؟ اشترك مجدداً من موقعنا."],
  },
  error: {
    en: ["Something went wrong.", "Please try again in a moment."],
    ar: ["حدث خطأ.", "يرجى المحاولة بعد قليل."],
  },
};

// lang: "en" | "ar" | "both" (when we don't know who's asking, e.g. a bad token)
// form: { action, button } renders a POST button (used for unsubscribe)
export function page({ key, lang, form }) {
  const langs = lang === "both" ? ["en", "ar"] : [lang === "ar" ? "ar" : "en"];
  const blocks = langs.map((l) => {
    const [title, body, btn] = PAGES[key][l];
    const rtl = l === "ar";
    const button = form
      ? `<form method="post" action="${esc(form.action)}"><button type="submit">${esc(btn || form.button)}</button></form>`
      : `<a class="home" href="/">${rtl ? "← العودة إلى الموقع" : "Back to the website →"}</a>`;
    return `<section lang="${l}" dir="${rtl ? "rtl" : "ltr"}" class="${rtl ? "ar" : "en"}"><h1>${esc(title)}</h1><p>${esc(body)}</p>${button}</section>`;
  });
  const title = PAGES[key][langs[0]][0];
  return `<!DOCTYPE html>
<html lang="${langs[0]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Wonder Cabinet</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Amiri&family=Instrument+Serif:ital@1&display=swap" rel="stylesheet">
<style>
  :root{--bg:${BG};--ink:${INK}}
  *{box-sizing:border-box}
  html,body{margin:0;background:var(--bg);color:var(--ink)}
  body{min-height:100vh;display:flex;flex-direction:column;font:16px/1.5 Helvetica,Arial,sans-serif}
  header{padding:20px 24px;border-bottom:1px solid var(--ink);font-size:13px;letter-spacing:.04em;text-transform:uppercase;display:flex;justify-content:space-between}
  header a{color:inherit;text-decoration:none}
  header .ar{font-family:"Amiri","Noto Naskh Arabic",serif;text-transform:none;letter-spacing:0;font-size:17px}
  main{flex:1;display:flex;flex-direction:column;justify-content:center;gap:56px;padding:48px 24px;max-width:640px;width:100%;margin:0 auto}
  h1{font-family:"Instrument Serif",Georgia,serif;font-style:italic;font-weight:400;font-size:clamp(36px,8vw,56px);line-height:1.05;margin:0 0 16px}
  section.ar h1,section.ar p,section.ar button,section.ar a{font-family:"Amiri","Noto Naskh Arabic",serif;font-style:normal}
  section.ar h1{font-size:clamp(32px,7vw,48px);line-height:1.3}
  section.ar p{font-size:19px}
  p{margin:0 0 28px;max-width:34em}
  button{font:inherit;background:var(--ink);color:var(--bg);border:0;padding:14px 26px;cursor:pointer}
  button:hover{opacity:.85}
  button:focus-visible,a:focus-visible{outline:2px solid var(--ink);outline-offset:3px}
  a.home{color:var(--ink)}
</style></head>
<body><header><a href="/">Wonder Cabinet</a><a class="ar" href="/" lang="ar">مجلس العجب</a></header>
<main>${blocks.join("")}</main></body></html>`;
}

// ── issue email (a newsletter issue from newsletter.issues) ──────────────
// body_en / body_ar are arrays of blocks:
//   { "type": "heading", "text": "…" }
//   { "type": "text",    "text": "…" }            (blank line = new paragraph)
//   { "type": "image",   "src": "https://…", "alt": "…", "href": "https://…" }
//   { "type": "button",  "text": "…", "href": "https://…" }
//   { "type": "event",   "title": "…", "when": "…", "where": "…", "href": "https://…" }
//   { "type": "divider" }
// A subscriber gets their own language; if the Arabic version is empty they get English.
const ISSUE_T = {
  en: { unsub: "Unsubscribe", why: "You're receiving this because you signed up for Wonder Cabinet's newsletter." },
  ar: { unsub: "إلغاء الاشتراك", why: "تصلك هذه الرسالة لأنك اشتركت في النشرة البريدية لمجلس العجب." },
};

export function issueLang(issue, lang) {
  const hasAr = issue.subject_ar && Array.isArray(issue.body_ar) && issue.body_ar.length > 0;
  return lang === "ar" && hasAr ? "ar" : "en";
}

const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "");

function blockHtml(b, font) {
  const a = (href, inner) => (safeUrl(href) ? `<a href="${esc(safeUrl(href))}" style="color:${INK};">${inner}</a>` : inner);
  switch (b && b.type) {
    case "heading":
      return `<tr><td style="padding-top:32px;font-size:24px;line-height:1.25;">${esc(b.text)}</td></tr>`;
    case "text":
      return String(b.text || "").split(/\n\s*\n/).map((p) =>
        `<tr><td style="padding-top:14px;">${esc(p).replace(/\n/g, "<br>")}</td></tr>`).join("");
    case "image": {
      if (!safeUrl(b.src)) return "";
      const img = `<img src="${esc(safeUrl(b.src))}" alt="${esc(b.alt || "")}" width="520" style="display:block;width:100%;max-width:520px;height:auto;border:0;">`;
      return `<tr><td style="padding-top:24px;">${safeUrl(b.href) ? `<a href="${esc(safeUrl(b.href))}">${img}</a>` : img}</td></tr>`;
    }
    case "button":
      if (!safeUrl(b.href)) return "";
      return `<tr><td style="padding-top:24px;"><a href="${esc(safeUrl(b.href))}" style="display:inline-block;background:${INK};color:${BG};text-decoration:none;padding:12px 22px;font-family:${font};">${esc(b.text)}</a></td></tr>`;
    case "event":
      return `<tr><td style="padding-top:18px;padding-bottom:14px;border-bottom:1px solid ${INK};">
<div style="font-size:19px;">${a(b.href, esc(b.title))}</div>
${b.when ? `<div style="font-size:14px;padding-top:4px;">${esc(b.when)}</div>` : ""}${b.where ? `<div style="font-size:14px;">${esc(b.where)}</div>` : ""}</td></tr>`;
    case "divider":
      return `<tr><td style="padding-top:28px;border-bottom:1px solid ${INK};font-size:0;line-height:0;">&nbsp;</td></tr>`;
    default:
      return "";
  }
}

function blockText(b) {
  switch (b && b.type) {
    case "heading": return `\n${String(b.text || "").toUpperCase()}\n`;
    case "text": return String(b.text || "");
    case "image": return safeUrl(b.href) ? `[${b.alt || "image"}] ${b.href}` : "";
    case "button": return safeUrl(b.href) ? `${b.text}: ${b.href}` : "";
    case "event": return [b.title, b.when, b.where, safeUrl(b.href)].filter(Boolean).join("\n");
    case "divider": return "———";
    default: return "";
  }
}

export function issueEmail({ issue, lang, unsubUrl }) {
  const l = issueLang(issue, lang);
  const t = ISSUE_T[l];
  const rtl = l === "ar";
  const dir = rtl ? "rtl" : "ltr";
  const font = rtl ? "'Amiri','Noto Naskh Arabic','Geeza Pro',serif" : "Helvetica,Arial,sans-serif";
  const subject = (rtl ? issue.subject_ar : issue.subject_en) || issue.subject_en || issue.title || "Wonder Cabinet";
  const preheader = (rtl ? issue.preheader_ar : issue.preheader_en) || "";
  const blocks = (rtl ? issue.body_ar : issue.body_en) || [];

  const html = `<!DOCTYPE html>
<html lang="${l}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${BG};">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};"><tr><td align="center" style="padding:40px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;color:${INK};font-family:${font};font-size:16px;line-height:1.5;" dir="${dir}">
<tr><td style="padding-bottom:28px;border-bottom:1px solid ${INK};font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:.04em;text-transform:uppercase;">Wonder Cabinet · <span style="font-family:'Amiri','Noto Naskh Arabic',serif;text-transform:none;letter-spacing:0;font-size:16px;">مجلس العجب</span></td></tr>
${blocks.map((b) => blockHtml(b, font)).join("\n")}
<tr><td style="height:40px;line-height:40px;font-size:0;">&nbsp;</td></tr>
<tr><td style="padding-top:16px;border-top:1px solid ${INK};font-size:12px;font-family:${font};">${esc(t.why)}<br>Karkafeh Street, Bethlehem, Palestine · <a href="https://wondercabinet.space" style="color:${INK};">wondercabinet.space</a> · <a href="${esc(unsubUrl)}" style="color:${INK};">${esc(t.unsub)}</a></td></tr>
</table></td></tr></table></body></html>`;

  const text = `${blocks.map(blockText).filter(Boolean).join("\n\n")}\n\n—\n${t.why}\nWonder Cabinet · مجلس العجب\nKarkafeh Street, Bethlehem, Palestine\nhttps://wondercabinet.space\n${t.unsub}: ${unsubUrl}\n`;
  return { subject, html, text, lang: l };
}
