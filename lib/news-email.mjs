// Newsletter issue email: turns an issue from newsletter.issues into
// email-client-safe HTML (tables, inline styles) and a plain-text version.
//
// Used in two places, so the preview is exactly what gets sent:
//   • api/news.mjs (via lib/news-templates.mjs) when sending / test-sending
//   • the composer in /news-admin (admin/news-composer.js), for the live preview
// It must stay free of Node-only imports: browsers load this file directly.
//
// body_en / body_ar are arrays of blocks:
//   { type: "style",   bg, panel, ink, link, font, size, width, header, langs, order }   (optional, first; the design)
//   { type: "heading", text, level: 1|2|3, align, font: "display"|"body", color }
//   { type: "rich",    html, align }      rich text from the composer (sanitised on every render)
//   { type: "text",    text }             plain text (blank line = new paragraph; older issues)
//   { type: "image",   src, alt, href, width: 10–100 (% of the column), align, caption }
//   { type: "button",  text, href, align, bg, color, radius, full }
//   { type: "event",   title, when, where, href }
//   { type: "divider", color, thickness, style: "solid"|"dashed"|"dotted" }
//   { type: "spacer",  height }
// A subscriber gets their own language; if the Arabic version is empty they get English.
// With langs: "both" on the style block, everyone gets one email with both versions.

export const BG = "#f6f3ea";
export const INK = "#1d24ff";

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const safeUrl = (u) => {
  const s = String(u || "").trim();
  return /^(https?:\/\/|mailto:|tel:)/i.test(s) ? s : "";
};
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)|[a-z]{3,20})$/i;
const color = (c, fallback) => (COLOR.test(String(c || "").trim()) && !/expression|url/i.test(c) ? String(c).trim() : fallback);
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const ALIGNS = ["left", "center", "right"];

// ── design ──────────────────────────────────────────────────────────────
// Fonts follow the website (assets/app.css: --ff-sans Helvetica Neue, --ff-ar Amiri;
// winter-program.css: Aref Ruqaa). Web fonts load in Apple Mail / iOS; elsewhere
// each stack falls back to a font every email client has.
export const FONTS = {
  sans: "'Helvetica Neue',Helvetica,Arial,sans-serif",
  serif: "Georgia,'Times New Roman',serif",
  display: "'Instrument Serif',Georgia,'Times New Roman',serif",
  mono: "'Courier New',Courier,monospace",
};
export const AR_FONTS = {
  amiri: "'Amiri','Noto Naskh Arabic','Geeza Pro','Arabic Typesetting',serif",
  naskh: "'Noto Naskh Arabic','Amiri','Geeza Pro',serif",
  sans: "'Segoe UI',Tahoma,'Geeza Pro','Noto Sans Arabic',sans-serif",
  ruqaa: "'Aref Ruqaa','Amiri','Geeza Pro',serif",
};
const AR_FONT = AR_FONTS.amiri;

// Heading styles. "title" and "headline" are the website's own (bold Helvetica
// Neue, titles in capitals; Arabic in bold Amiri).
export const HEADING_STYLES = {
  title:    { label: "Website title (bold capitals)", en: { font: "sans", weight: 700, upper: true, lh: 1.02 }, ar: { font: "amiri", weight: 700, lh: 1.25 } },
  headline: { label: "Website headline (bold)", en: { font: "sans", weight: 700, lh: 1.1 }, ar: { font: "amiri", weight: 700, lh: 1.3 } },
  serif:    { label: "Instrument Serif italic", en: { font: "display", weight: 400, italic: true, lh: 1.15 }, ar: { font: "amiri", weight: 400, lh: 1.3 } },
  calli:    { label: "Calligraphy (Aref Ruqaa in Arabic)", en: { font: "display", weight: 400, italic: true, lh: 1.15 }, ar: { font: "ruqaa", weight: 700, lh: 1.4 } },
  kicker:   { label: "Small label (capitals)", en: { font: "sans", weight: 700, upper: true, lh: 1.3, fixed: 0.8, track: ".04em" }, ar: { font: "amiri", weight: 700, lh: 1.4, fixed: 0.95 } },
  body:     { label: "Same as body text (bold)", en: { font: null, weight: 700, lh: 1.25 }, ar: { font: null, weight: 700, lh: 1.35 } },
};
const LEVEL_SCALE = [0, 2.1, 1.5, 1.2];

// CSS for a heading: { family, css } where css is inline-style text without font-family
export function headingCss(style, level, d, rtl) {
  const st = (HEADING_STYLES[style] || HEADING_STYLES.serif)[rtl ? "ar" : "en"];
  const lvl = [1, 2, 3].includes(+level) ? +level : 2;
  const base = rtl ? d.size + 2 : d.size;
  const size = Math.round(st.fixed ? base * st.fixed : base * LEVEL_SCALE[lvl]);
  const family = st.font ? (rtl ? AR_FONTS[st.font] : FONTS[st.font]) : rtl ? AR_FONTS[d.arFont] : FONTS[d.font];
  const css = `font-size:${size}px;line-height:${st.lh};font-weight:${st.weight === 700 ? "bold" : "normal"};font-style:${st.italic ? "italic" : "normal"};${st.upper ? "text-transform:uppercase;" : ""}letter-spacing:${st.track || "0"}`;
  return { family, css };
}
export const headingStyleOf = (b, d) => (HEADING_STYLES[b.style] ? b.style : b.font === "body" ? "body" : b.font === "display" ? "serif" : d.heading);

// font-family in rich text: only these, mapped to full email-safe stacks
const FAMILY_MAP = [
  [/instrument/, FONTS.display], [/ruqaa/, AR_FONTS.ruqaa], [/naskh/, AR_FONTS.naskh], [/amiri/, AR_FONTS.amiri],
  [/tahoma|segoe/, AR_FONTS.sans], [/georgia|times/, FONTS.serif], [/courier|mono/, FONTS.mono], [/helvetica|arial|sans-serif/, FONTS.sans],
];
const familyOf = (v) => { for (const [re, stack] of FAMILY_MAP) if (re.test(v)) return stack; return null; };

export const DEFAULT_DESIGN = { bg: BG, panel: BG, ink: INK, link: INK, font: "sans", arFont: "amiri", heading: "serif", size: 16, width: 560, header: true, langs: "own", order: "en" };

export function designOf(blocks) {
  const s = (Array.isArray(blocks) ? blocks : []).find((b) => b && b.type === "style") || {};
  return {
    bg: color(s.bg, DEFAULT_DESIGN.bg),
    panel: color(s.panel, DEFAULT_DESIGN.panel),
    ink: color(s.ink, DEFAULT_DESIGN.ink),
    link: color(s.link, color(s.ink, DEFAULT_DESIGN.link)),
    font: FONTS[s.font] ? s.font : DEFAULT_DESIGN.font,
    arFont: AR_FONTS[s.arFont] ? s.arFont : DEFAULT_DESIGN.arFont,
    heading: HEADING_STYLES[s.heading] ? s.heading : DEFAULT_DESIGN.heading,
    size: num(s.size, 13, 22, DEFAULT_DESIGN.size),
    width: num(s.width, 420, 720, DEFAULT_DESIGN.width),
    header: s.header !== false,
    langs: s.langs === "both" ? "both" : "own",
    order: s.order === "ar" ? "ar" : "en",
  };
}

// ── rich text sanitiser ─────────────────────────────────────────────────
// Keeps a small set of tags and inline styles that email clients understand,
// escapes all text, drops everything else (scripts, classes, events, images…).
// With `base` it also writes the email styles onto each tag (inline, since
// most clients ignore <style>).
const TAGS = { p: "p", div: "p", br: "br", strong: "strong", b: "strong", em: "em", i: "em", u: "u", s: "s", strike: "s", del: "s",
  a: "a", ul: "ul", ol: "ol", li: "li", span: "span", font: "span", blockquote: "blockquote", h1: "h1", h2: "h2", h3: "h3", h4: "h3", sub: "sub", sup: "sup" };
const VOID = new Set(["br"]);
const SKIP = new Set(["script", "style", "head", "title", "iframe", "object", "embed", "template", "noscript", "svg", "math", "textarea", "select", "button"]);
const STYLE_OK = {
  "color": (v) => COLOR.test(v),
  "background-color": (v) => COLOR.test(v),
  "font-weight": (v) => /^(bold|normal|[1-9]00)$/.test(v),
  "font-style": (v) => /^(italic|normal)$/.test(v),
  "text-decoration": (v) => /^(none|underline|line-through|underline line-through|line-through underline)$/.test(v),
  "text-decoration-line": (v) => /^(none|underline|line-through|underline line-through|line-through underline)$/.test(v),
  "text-align": (v) => /^(left|right|center|justify|start|end)$/.test(v),
  "font-size": (v) => /^(1[0-9]|[2-5][0-9]|60)px$/.test(v),
};
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
  if (e[0] === "#") {
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
  }
  return ENT[e.toLowerCase()] ?? m;
});
const escText = (s) => esc(decode(s)).replace(/ /g, "&nbsp;");

function cleanStyle(raw) {
  const out = [];
  for (const decl of decode(raw || "").split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    let prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim().toLowerCase().replace(/\s*!important$/, "").replace(/\s+/g, " ");
    if (prop === "text-decoration-line") prop = "text-decoration";
    if (prop === "font-family") { const f = familyOf(val); if (f) out.push(`font-family:${f}`); continue; }
    if (STYLE_OK[prop] && STYLE_OK[prop](val) && !/expression|url|\\/.test(val)) out.push(`${prop}:${val}`);
  }
  return out;
}

const findLast = (stack, tag) => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === tag) return i; return -1; };

export function cleanRich(html, base) {
  const src = String(html || "").slice(0, 200_000);
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
  const out = [], stack = [];
  let skip = null, m;
  while ((m = re.exec(src))) {
    const [all, close, rawTag, attrs, text] = m;
    if (skip) { if (close && rawTag && rawTag.toLowerCase() === skip) skip = null; continue; }
    if (text != null) { out.push(escText(text)); continue; }
    if (all === "<") { out.push("&lt;"); continue; }
    if (!rawTag) continue; // comment
    const lower = rawTag.toLowerCase();
    if (!close && SKIP.has(lower)) { if (!/\/\s*$/.test(attrs)) skip = lower; continue; }
    const tag = TAGS[lower];
    if (!tag) continue;
    if (close) {
      if (VOID.has(tag)) continue;
      const at = findLast(stack, tag);
      if (at < 0) continue;
      while (stack.length > at) { const e = stack.pop(); if (e.out) out.push(`</${e.tag}>`); }
      continue;
    }
    // attributes
    const a = {};
    const are = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let am;
    while ((am = are.exec(attrs || ""))) a[am[1].toLowerCase()] = am[3] ?? am[4] ?? am[5] ?? "";
    let styles = cleanStyle(a.style);
    if (lower === "b" || lower === "strong") styles = styles.filter((s) => !s.startsWith("font-weight:normal") && !s.startsWith("font-weight:400"));
    if (lower === "font" && a.color && COLOR.test(a.color)) styles.push(`color:${a.color}`);
    if (lower === "font" && a.face && familyOf(a.face.toLowerCase())) styles.push(`font-family:${familyOf(a.face.toLowerCase())}`);
    if (a.align && /^(left|right|center|justify)$/i.test(a.align) && tag !== "span") styles.push(`text-align:${a.align.toLowerCase()}`);
    let attrOut = "";
    if (tag === "a") {
      const href = safeUrl(decode(a.href || ""));
      if (!href) { stack.push({ tag: "a", out: false }); continue; }
      attrOut += ` href="${esc(href)}"`;
      if (!base) attrOut += ` target="_blank" rel="noopener"`;
    }
    if (a.dir && /^(rtl|ltr|auto)$/i.test(a.dir) && tag !== "br") attrOut += ` dir="${a.dir.toLowerCase()}"`;
    if (base && base[tag] != null) styles = [base[tag], ...styles].filter(Boolean);
    if (tag === "span" && !styles.length && !attrOut) { stack.push({ tag, out: false }); continue; } // drop bare spans
    if (styles.length) attrOut += ` style="${esc(styles.join(";"))}"`;
    if (VOID.has(tag)) { out.push(`<${tag}>`); continue; }
    // a block inside an open <p> closes it, as a browser would
    if (["p", "ul", "ol", "blockquote", "h1", "h2", "h3"].includes(tag)) {
      const pAt = findLast(stack, "p");
      if (pAt >= 0) while (stack.length > pAt) { const e = stack.pop(); if (e.out) out.push(`</${e.tag}>`); }
    }
    stack.push({ tag, out: true });
    out.push(`<${tag}${attrOut}>`);
  }
  while (stack.length) { const e = stack.pop(); if (e.out) out.push(`</${e.tag}>`); }
  return out.join("");
}

// rich HTML → plain text for the text/plain part
export function richText(html) {
  return decode(cleanRich(html)
    .replace(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (m, href, inner) => {
      const label = inner.replace(/<[^>]+>/g, "");
      const url = decode(href);
      return label.trim() === url.trim() ? url : `${label} (${url})`;
    })
    .replace(/<br>/g, "\n")
    .replace(/<li[^>]*>/g, "• ")
    .replace(/<(h1|h2|h3|blockquote)[^>]*>/g, "\n")
    .replace(/<\/li>/g, "\n")
    .replace(/<\/(p|h1|h2|h3|blockquote)>/g, "\n\n")
    .replace(/<\/(ul|ol)>/g, "\n")
    .replace(/<[^>]+>/g, ""))
    .replace(/ /g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── blocks ──────────────────────────────────────────────────────────────
export function issueLang(issue, lang) {
  const hasAr = issue.subject_ar && Array.isArray(issue.body_ar) && issue.body_ar.some((b) => b && b.type !== "style");
  return lang === "ar" && hasAr ? "ar" : "en";
}

const ISSUE_T = {
  en: { unsub: "Unsubscribe", why: "You're receiving this because you signed up for Wonder Cabinet's newsletter.", view: "" },
  ar: { unsub: "إلغاء الاشتراك", why: "تصلك هذه الرسالة لأنك اشتركت في النشرة البريدية لمجلس العجب.", view: "" },
};

function richBase(d, font, rtl) {
  const side = rtl ? "right" : "left";
  const hx = (lvl) => { const h = headingCss(d.heading, lvl, d, rtl); return `font-family:${h.family};${h.css}`; };
  return {
    p: "margin:0 0 14px",
    h1: `margin:0 0 12px;${hx(1)}`,
    h2: `margin:0 0 10px;${hx(2)}`,
    h3: `margin:0 0 8px;${hx(3)}`,
    ul: `margin:0 0 14px;padding-${side}:24px;padding-${rtl ? "left" : "right"}:0`,
    ol: `margin:0 0 14px;padding-${side}:24px;padding-${rtl ? "left" : "right"}:0`,
    li: "margin:0 0 6px",
    blockquote: `margin:0 0 14px;padding-${side}:14px;border-${side}:3px solid ${d.ink};font-style:italic`,
    a: `color:${d.link};text-decoration:underline`,
    strong: "font-weight:bold", em: "font-style:italic", u: "text-decoration:underline", s: "text-decoration:line-through",
    span: "", sub: "", sup: "",
  };
}

function blockHtml(b, d, font, rtl) {
  const w = d.width;
  const alignOf = (x, dflt) => (ALIGNS.includes(x) ? x : dflt);
  const start = rtl ? "right" : "left";
  switch (b && b.type) {
    case "heading": {
      const lvl = [1, 2, 3].includes(+b.level) ? +b.level : 2;
      const h = headingCss(headingStyleOf(b, d), lvl, d, rtl);
      return `<tr><td class="wc-px" align="${alignOf(b.align, start)}" style="padding:${lvl === 1 ? 32 : 26}px 32px 0;text-align:${alignOf(b.align, start)};font-family:${h.family};${h.css};color:${color(b.color, d.ink)};">${esc(b.text).replace(/\n/g, "<br>")}</td></tr>`;
    }
    case "rich": {
      const html = cleanRich(b.html, richBase(d, font, rtl));
      if (!html.replace(/<[^>]+>|&nbsp;|\s/g, "")) return "";
      return `<tr><td class="wc-px wc-rich" style="padding:18px 32px 0;text-align:${alignOf(b.align, start)};">${html}</td></tr>`;
    }
    case "text":
      return String(b.text || "").split(/\n\s*\n/).map((p) =>
        `<tr><td class="wc-px" style="padding:14px 32px 0;">${esc(p).replace(/\n/g, "<br>")}</td></tr>`).join("");
    case "image": {
      if (!safeUrl(b.src) || /^(mailto|tel):/i.test(b.src)) return "";
      const inner = w - 64;
      const pct = num(b.width, 10, 100, 100);
      const full = b.bleed === true;
      const px = Math.round((full ? w : inner) * pct / 100);
      const al = alignOf(b.align, "center");
      const img = `<img src="${esc(safeUrl(b.src))}" alt="${esc(b.alt || "")}" width="${px}" style="display:block;width:100%;max-width:${px}px;height:auto;border:0;outline:none;text-decoration:none;${al === "center" ? "margin:0 auto;" : ""}">`;
      const linked = safeUrl(b.href) ? `<a href="${esc(safeUrl(b.href))}" style="text-decoration:none;">${img}</a>` : img;
      const cap = b.caption ? `<div style="padding-top:8px;font-size:${Math.max(12, d.size - 3)}px;opacity:.8;text-align:${al};">${esc(b.caption)}</div>` : "";
      return `<tr><td class="${full ? "" : "wc-px"}" align="${al}" style="padding:24px ${full ? 0 : 32}px 0;"><table role="presentation" cellpadding="0" cellspacing="0" width="${px}" align="${al}" style="width:100%;max-width:${px}px;"><tr><td>${linked}${cap}</td></tr></table></td></tr>`;
    }
    case "button": {
      if (!safeUrl(b.href)) return "";
      const al = alignOf(b.align, start);
      const bg = color(b.bg, d.ink), fg = color(b.color, d.panel);
      const r = num(b.radius, 0, 40, 0);
      const fullW = b.full === true;
      return `<tr><td class="wc-px" align="${al}" style="padding:26px 32px 0;"><table role="presentation" cellpadding="0" cellspacing="0" ${fullW ? 'width="100%"' : ""} align="${al}" style="border-collapse:separate;${al === "center" ? "margin:0 auto;" : ""}"><tr><td align="center" bgcolor="${esc(bg)}" style="background:${bg};border-radius:${r}px;"><a href="${esc(safeUrl(b.href))}" style="display:${fullW ? "block" : "inline-block"};padding:13px 26px;font-family:${font};font-size:${d.size}px;line-height:1.2;color:${fg};text-decoration:none;border-radius:${r}px;">${esc(b.text || "Read more")}</a></td></tr></table></td></tr>`;
    }
    case "event": {
      const a = (href, inner) => (safeUrl(href) ? `<a href="${esc(safeUrl(href))}" style="color:${d.ink};text-decoration:none;">${inner}</a>` : inner);
      return `<tr><td class="wc-px" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:18px 0 14px;border-bottom:1px solid ${d.ink};">
<div style="font-size:${d.size + 3}px;">${a(b.href, esc(b.title))}</div>
${b.when ? `<div style="font-size:${d.size - 2}px;padding-top:4px;">${esc(b.when)}</div>` : ""}${b.where ? `<div style="font-size:${d.size - 2}px;">${esc(b.where)}</div>` : ""}</td></tr></table></td></tr>`;
    }
    case "divider": {
      const st = ["solid", "dashed", "dotted"].includes(b.style) ? b.style : "solid";
      return `<tr><td class="wc-px" style="padding:28px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:${num(b.thickness, 1, 8, 1)}px ${st} ${color(b.color, d.ink)};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table></td></tr>`;
    }
    case "spacer": {
      const h = num(b.height, 4, 160, 32);
      return `<tr><td style="height:${h}px;line-height:${h}px;font-size:0;">&nbsp;</td></tr>`;
    }
    default:
      return "";
  }
}

function blockText(b) {
  switch (b && b.type) {
    case "heading": return `\n${String(b.text || "").toUpperCase()}\n`;
    case "rich": return richText(b.html);
    case "text": return String(b.text || "");
    case "image": return safeUrl(b.href) ? `[${b.alt || "image"}] ${b.href}` : b.alt ? `[${b.alt}]` : "";
    case "button": return safeUrl(b.href) ? `${b.text}: ${b.href}` : "";
    case "event": return [b.title, b.when, b.where, safeUrl(b.href)].filter(Boolean).join("\n");
    case "divider": return "———";
    default: return "";
  }
}

// "Both languages in one email": the style block carries langs: "both"
// (and order: "en" | "ar" for which comes first). Everyone then gets one
// email with the English and Arabic versions stacked.
export function isBilingual(issue) {
  const st = (issue.body_en || []).find((b) => b && b.type === "style") || {};
  return st.langs === "both";
}
function bilingualOrder(issue) {
  const st = (issue.body_en || []).find((b) => b && b.type === "style") || {};
  return st.order === "ar" ? ["ar", "en"] : ["en", "ar"];
}
const hasArabic = (issue) => Array.isArray(issue.body_ar) && issue.body_ar.some((b) => b && b.type !== "style");

function shell({ lang, dir, d, size, font, subject, preheader, rows }) {
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${esc(subject)}</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Amiri:ital,wght@0,400;0,700;1,400&family=Aref+Ruqaa:wght@400;700&family=Instrument+Serif:ital@0;1&family=Noto+Naskh+Arabic:wght@400;700&display=swap" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>table,td{font-family:Arial,sans-serif!important}</style><![endif]-->
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  img{-ms-interpolation-mode:bicubic}
  .wc-rich p:last-child,.wc-rich ul:last-child,.wc-rich ol:last-child{margin-bottom:0!important}
  @media only screen and (max-width:620px){
    .wc-outer{padding:0!important}
    .wc-px{padding-left:20px!important;padding-right:20px!important}
  }
</style></head>
<body style="margin:0;padding:0;background:${d.bg};">
${preheader ? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${d.bg};">${esc(preheader)}${"&#8199;&#65279;&#847; ".repeat(40)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${esc(d.bg)}" style="background:${d.bg};"><tr><td class="wc-outer" align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="${d.width}" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${esc(d.panel)}" style="max-width:${d.width}px;background:${d.panel};color:${d.ink};font-family:${font};font-size:${size}px;line-height:1.55;" dir="${dir}">
${d.header ? `<tr><td class="wc-px" style="padding:28px 32px 22px;border-bottom:1px solid ${d.ink};font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:${d.ink};">Wonder Cabinet · <span style="font-family:${AR_FONT};text-transform:none;letter-spacing:0;font-size:16px;">مجلس العجب</span></td></tr>` : ""}
${rows}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

const footerRow = (d, font, dir, inner) =>
  `<tr><td class="wc-px" dir="${dir}" style="padding:16px 32px 28px;border-top:1px solid ${d.ink};font-size:12px;line-height:1.5;font-family:${font};color:${d.ink};text-align:${dir === "rtl" ? "right" : "left"};">${inner}</td></tr>`;
const spacerRow = (h) => `<tr><td style="height:${h}px;line-height:${h}px;font-size:0;">&nbsp;</td></tr>`;

export function issueEmail({ issue, lang, unsubUrl }) {
  if (isBilingual(issue) && hasArabic(issue)) return bilingualEmail({ issue, unsubUrl });
  const l = issueLang(issue, lang);
  const t = ISSUE_T[l];
  const rtl = l === "ar";
  const dir = rtl ? "rtl" : "ltr";
  const all = (rtl ? issue.body_ar : issue.body_en) || [];
  const d = designOf(all);
  const blocks = all.filter((b) => b && b.type !== "style");
  const font = rtl ? AR_FONTS[d.arFont] : FONTS[d.font];
  const subject = (rtl ? issue.subject_ar : issue.subject_en) || issue.subject_en || issue.title || "Wonder Cabinet";
  const preheader = (rtl ? issue.preheader_ar : issue.preheader_en) || "";
  const size = rtl ? d.size + 2 : d.size;
  const rows = `${blocks.map((b) => blockHtml(b, d, font, rtl)).join("\n")}
${spacerRow(40)}
${footerRow(d, font, dir, `${esc(t.why)}<br>Karkafeh Street, Bethlehem, Palestine · <a href="https://wondercabinet.space" style="color:${d.ink};">wondercabinet.space</a> · <a href="${esc(unsubUrl)}" style="color:${d.ink};">${esc(t.unsub)}</a>`)}`;
  const html = shell({ lang: l, dir, d, size, font, subject, preheader, rows });
  const text = `${blocks.map(blockText).filter(Boolean).join("\n\n")}\n\n—\n${t.why}\nWonder Cabinet · مجلس العجب\nKarkafeh Street, Bethlehem, Palestine\nhttps://wondercabinet.space\n${t.unsub}: ${unsubUrl}\n`;
  return { subject, html, text, lang: l, preheader };
}

// One email, both languages stacked (English first unless order is "ar").
function bilingualEmail({ issue, unsubUrl }) {
  const order = bilingualOrder(issue);
  const d = designOf(issue.body_en || []);
  const part = (l) => {
    const rtl = l === "ar";
    return { l, rtl, dir: rtl ? "rtl" : "ltr", font: rtl ? AR_FONTS[d.arFont] : FONTS[d.font], size: rtl ? d.size + 2 : d.size,
      blocks: (issue[`body_${l}`] || []).filter((b) => b && b.type !== "style") };
  };
  const [a, b] = order.map(part);
  const subjects = order.map((l) => issue[`subject_${l}`]).filter(Boolean);
  const subject = subjects.join(" · ") || issue.title || "Wonder Cabinet";
  const preheader = order.map((l) => issue[`preheader_${l}`]).filter(Boolean).join(" · ");
  // a small note under the header pointing to the other language further down
  const jump = (p) => p.l === "en" ? "العربية في الأسفل ↓" : "English below ↓";
  const section = (p) => `<tr><td dir="${p.dir}" style="padding:0;font-family:${p.font};font-size:${p.size}px;text-align:${p.rtl ? "right" : "left"};" lang="${p.l}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${p.dir}">
${p.blocks.map((x) => blockHtml(x, d, p.font, p.rtl)).join("\n")}
</table></td></tr>`;
  const rows = `<tr><td class="wc-px" dir="${b.dir}" style="padding:14px 32px 0;font-family:${b.font};font-size:13px;text-align:${a.rtl ? "left" : "right"};opacity:.8;">${esc(jump(a))}</td></tr>
${section(a)}
${spacerRow(36)}
<tr><td class="wc-px" style="padding:0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid ${d.ink};font-size:0;line-height:0;height:1px;">&nbsp;</td></tr></table></td></tr>
${section(b)}
${spacerRow(40)}
${footerRow(d, FONTS.sans, "ltr", `${esc(ISSUE_T.en.why)}<br><span dir="rtl" style="font-family:${AR_FONT};font-size:13px;">${esc(ISSUE_T.ar.why)}</span><br>Karkafeh Street, Bethlehem, Palestine · <a href="https://wondercabinet.space" style="color:${d.ink};">wondercabinet.space</a> · <a href="${esc(unsubUrl)}" style="color:${d.ink};">${esc(ISSUE_T.en.unsub)} · <span style="font-family:${AR_FONT};">${esc(ISSUE_T.ar.unsub)}</span></a>`)}`;
  const html = shell({ lang: a.l, dir: a.dir, d, size: a.size, font: a.font, subject, preheader, rows });
  const txt = (p) => p.blocks.map(blockText).filter(Boolean).join("\n\n");
  const text = `${txt(a)}\n\n————————\n\n${txt(b)}\n\n—\n${ISSUE_T.en.why}\n${ISSUE_T.ar.why}\nWonder Cabinet · مجلس العجب\nKarkafeh Street, Bethlehem, Palestine\nhttps://wondercabinet.space\n${ISSUE_T.en.unsub} · ${ISSUE_T.ar.unsub}: ${unsubUrl}\n`;
  return { subject, html, text, lang: "both", preheader };
}
