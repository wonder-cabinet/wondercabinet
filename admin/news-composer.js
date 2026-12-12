// Email composer for /news-admin (Emails tab).
//
// Edits a newsletter issue (newsletter.issues) as a list of blocks per language
// and shows a live preview rendered by lib/news-email.mjs — the same code the
// server uses when it sends, so what you see is what subscribers get.
// Saves drafts through /api/news?a=admin (issue_* ops) and sends through the
// existing /api/news?a=send flow (test sends, then the real send).

import { issueEmail, cleanRich, designOf, DEFAULT_DESIGN, FONTS, AR_FONTS, HEADING_STYLES, headingCss, headingStyleOf } from "/lib/news-email.mjs";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("en-GB");
const clone = (x) => JSON.parse(JSON.stringify(x));
const h = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };

// ── API ─────────────────────────────────────────────────────────────────
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.style.display = "block";
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.style.display = "none"), 3500);
}
async function call(url, body) {
  const token = sessionStorage.getItem("wcNewsToken") || "";
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(out.error || `Error ${res.status}`); e.status = res.status; throw e; }
  return out;
}
const admin = (op, args = {}) => call("/api/news?a=admin", { op, ...args });
const sendApi = (args) => call("/api/news?a=send", args);

// ── blocks ──────────────────────────────────────────────────────────────
const TYPES = {
  heading: { label: "Heading", desc: "A title or section heading", make: () => ({ type: "heading", text: "", level: 2, align: "" }) },
  rich: { label: "Text", desc: "Paragraphs, links and lists", make: () => ({ type: "rich", html: "<p></p>" }) },
  image: { label: "Image", desc: "A photo or poster, can link", make: () => ({ type: "image", src: "", alt: "", href: "", width: 100, align: "center" }) },
  button: { label: "Button", desc: "A link people can tap", make: () => ({ type: "button", text: "Read more", href: "https://wondercabinet.space", align: "" }) },
  event: { label: "Event", desc: "Title, date and place", make: () => ({ type: "event", title: "", when: "", where: "Wonder Cabinet, Bethlehem", href: "" }) },
  divider: { label: "Divider", desc: "A line between sections", make: () => ({ type: "divider", thickness: 1, style: "solid" }) },
  spacer: { label: "Spacer", desc: "Empty space", make: () => ({ type: "spacer", height: 32 }) },
  text: { label: "Plain text", make: () => ({ type: "text", text: "" }), hidden: true },
};

const TEMPLATES = {
  blank: { name: "Blank", desc: "A heading and a paragraph.", style: { heading: "title" }, blocks: () => [
    { type: "heading", text: "", level: 1 },
    { type: "rich", html: "<p></p>" },
  ] },
  announce: { name: "Announcement", desc: "Big image, headline, text and a button.", style: { heading: "title" }, blocks: () => [
    { type: "image", src: "", alt: "", width: 100, align: "center" },
    { type: "heading", text: "Something new at Wonder Cabinet", level: 1 },
    { type: "rich", html: "<p>Tell people what's happening, when, and why they should come.</p>" },
    { type: "button", text: "Find out more", href: "https://wondercabinet.space", align: "" },
  ] },
  program: { name: "What's on", desc: "A short intro and a list of events.", style: { heading: "title" }, blocks: () => [
    { type: "heading", text: "This week at Wonder Cabinet", level: 1 },
    { type: "rich", html: "<p>A short note to open the week.</p>" },
    { type: "event", title: "Event title", when: "Thursday 18 December · 19:00", where: "Wonder Cabinet, Bethlehem", href: "https://wondercabinet.space" },
    { type: "event", title: "Event title", when: "Saturday 20 December · 11:00", where: "Wonder Cabinet, Bethlehem", href: "https://wondercabinet.space" },
    { type: "spacer", height: 8 },
    { type: "button", text: "See the full programme", href: "https://wondercabinet.space", align: "" },
  ] },
  letter: { name: "Letter", desc: "Just words, in a serif, like a note.", style: { font: "serif", heading: "serif" }, blocks: () => [
    { type: "rich", html: "<p>Dear friends,</p><p></p><p>With warmth,<br>Wonder Cabinet</p>" },
  ] },
};

const PALETTES = [
  { name: "Cabinet", bg: "#f6f3ea", panel: "#f6f3ea", ink: "#1d24ff", link: "#1d24ff" },
  { name: "Blue paper", bg: "#1d24ff", panel: "#f6f3ea", ink: "#1d24ff", link: "#1d24ff" },
  { name: "Ink", bg: "#1d24ff", panel: "#1d24ff", ink: "#f6f3ea", link: "#f6f3ea" },
  { name: "White", bg: "#ffffff", panel: "#ffffff", ink: "#111111", link: "#1d24ff" },
  { name: "Night", bg: "#111111", panel: "#1b1b1f", ink: "#f6f3ea", link: "#9fa3ff" },
];

// ── state ───────────────────────────────────────────────────────────────
let lists = [];
// the lists an email goes to ([] = everyone who is subscribed)
const listIdsOf = (x) => (x && Array.isArray(x.list_ids) && x.list_ids.length ? x.list_ids : x && x.list_id ? [x.list_id] : []);
const listNameOf = (id) => (lists.find((l) => l.id === id) || {}).name || "a deleted list";
const audienceLabel = (x) => { const ids = listIdsOf(x); return ids.length ? ids.map(listNameOf).join(", ") : "Everyone"; };
let issue = null;        // the issue being edited (server row + local edits)
let lang = "en";
let sel = -1;            // selected block index
let device = "desktop";  // desktop | mobile | text
let tab = "content";
let dirty = false, saving = null, saveTimer = null, lastSaved = null;
let undo = [], redo = [];
const readOnly = () => issue && issue.status !== "draft";
const bodyKey = () => `body_${lang}`;
const blocks = () => issue[bodyKey()] || (issue[bodyKey()] = []);
const content = () => blocks().filter((b) => b.type !== "style");

// the style block is kept first in both languages so the design is shared
function design() { return designOf(issue.body_en || []); }
function setDesign(patch) {
  const d = { ...design(), ...patch };
  for (const k of ["body_en", "body_ar"]) {
    const arr = (issue[k] || []).filter((b) => b.type !== "style");
    if (k === "body_ar" && !arr.length) { issue[k] = []; continue; }
    issue[k] = [{ type: "style", ...d }, ...arr];
  }
}

// index helpers: the UI works on content() indexes; the stored array may start with a style block
function realIndex(i) { return blocks()[0] && blocks()[0].type === "style" ? i + 1 : i; }
function setContent(arr) {
  const st = blocks().find((b) => b.type === "style");
  issue[bodyKey()] = st ? [st, ...arr] : arr;
}

// ── emails list (the tab) ───────────────────────────────────────────────
const pane = () => $("#emailsPane");

async function loadList() {
  pane().innerHTML = `<div class="em-head"><h1>Emails</h1><button class="b" id="emNew">New email</button></div><p class="muted">Loading…</p>`;
  $("#emNew").onclick = newEmail;
  try {
    const [rows, ls] = await Promise.all([admin("issues"), admin("lists")]);
    lists = ls;
    renderList(rows);
  } catch (e) { pane().querySelector("p").textContent = e.message; }
}

function renderList(rows) {
  pane().innerHTML = `<div class="em-head"><h1>Emails</h1><button class="b" id="emNew">New email</button></div>
    ${rows.length ? `<table><thead><tr><th>Email</th><th>Status</th><th>To</th><th>Edited</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr>
      <td><a href="#" data-open="${r.id}" class="em-title">${esc(r.title || "Untitled email")}</a><div class="em-sub muted">${esc(r.subject_en || "No subject yet")}${r.subject_ar ? ` · <span dir="rtl">${esc(r.subject_ar)}</span>` : ""}</div></td>
      <td><span class="pill st-${r.status}">${r.status}</span>${r.sent_at ? `<div class="muted em-sub">${new Date(r.sent_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</div>` : ""}</td>
      <td>${esc(audienceLabel(r))}</td>
      <td class="muted">${new Date(r.updated_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
      <td class="em-actions">${r.status !== "draft" ? `<button class="b" data-report="${r.id}">Report</button>` : ""}<button class="b ghost" data-open="${r.id}">${r.status === "draft" ? "Edit" : "View"}</button><button class="b ghost" data-dup="${r.id}">Duplicate</button>${r.status === "draft" ? `<button class="b ghost" data-delete="${r.id}">Delete</button>` : ""}</td>
    </tr>`).join("")}</tbody></table>`
    : `<div class="note">No emails yet. Press <b>New email</b> to write the first one. Nothing is sent until you press Send and confirm.</div>`}`;
  $("#emNew").onclick = newEmail;
  pane().onclick = async (e) => {
    const rp = e.target.closest("[data-report]");
    if (rp) return showReport(rp.dataset.report);
    const o = e.target.closest("[data-open]"), d = e.target.closest("[data-dup]"), x = e.target.closest("[data-delete]");
    if (o) { e.preventDefault(); openEmail(o.dataset.open); }
    if (d) { const r = await admin("issue_duplicate", { id: d.dataset.dup }); toast("Copied. Opening the copy."); openEmail(r.id); }
    if (x) {
      const r = rows.find((y) => y.id === x.dataset.delete);
      if (!confirm(`Delete the draft "${r.title || "Untitled email"}"? This can't be undone.`)) return;
      await admin("issue_delete", { id: r.id }); toast("Draft deleted."); loadList();
    }
  };
}

// ── report: who it went to, who opened it ───────────────────────────────
const when = (t) => (t ? new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const STATUS_LABEL = { sent: "sent", failed: "failed", unknown: "not sure", queued: "waiting", sending: "sending now", skipped: "skipped (unsubscribed)", bounced: "bounced", complained: "spam complaint" };

async function showReport(id) {
  if ($("#composer") && !$("#composer").classList.contains("hide")) closeComposer(true);
  if (!lists.length) { try { lists = await admin("lists"); } catch {} }
  pane().innerHTML = `<p class="muted">Loading report…</p>`;
  let r;
  try { r = await admin("issue_report", { id }); } catch (e) { pane().innerHTML = `<p class="warn">${esc(e.message)}</p>`; return; }
  const rows = r.rows, p = r.progress || {}, c = p.counts || {};
  const n = (k) => Number(c[k] || 0);
  const delivered = n("sent");
  const opened = rows.filter((x) => x.opened_at).length;
  const clicked = rows.filter((x) => x.first_click_at).length;
  const unsubs = rows.filter((x) => x.unsubscribed_at).length;
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  const listName = audienceLabel(r.issue);
  let filter = "all", q = "";
  pane().innerHTML = `
    <div class="em-head"><div><a href="#" id="rpBack">← Emails</a><h1 style="margin-top:8px">${esc(r.issue.title || "Untitled email")}</h1>
      <div class="muted">${esc(r.issue.subject_en || "")} · to ${esc(listName)} · <span class="pill st-${r.issue.status}">${p.unknown ? "interrupted" : r.issue.status}</span>${r.issue.sent_at ? ` · finished ${when(r.issue.sent_at)}` : ""}</div></div>
      <div class="row"><button class="b ghost" id="rpRefresh">Refresh</button><button class="b ghost" id="rpCsv">Download CSV</button><button class="b ghost" id="rpOpen">View email</button></div></div>
    <div class="cards">
      <div class="card"><div class="n">${fmt(rows.length)}</div><div class="l">Recipients</div></div>
      <div class="card"><div class="n">${fmt(delivered)}</div><div class="l">Sent</div></div>
      <div class="card"><div class="n">${r.opens_tracked ? fmt(opened) : "–"}</div><div class="l">Opened ${r.opens_tracked && delivered ? `(${pct(opened, delivered)})` : ""}</div></div>
      ${r.clicks_tracked ? `<div class="card"><div class="n">${fmt(clicked)}</div><div class="l">Clicked a link ${delivered ? `(${pct(clicked, delivered)})` : ""}</div></div>
      <div class="card"><div class="n">${fmt(unsubs)}</div><div class="l">Unsubscribed</div></div>` : ""}
      <div class="card"><div class="n">${fmt(n("failed") + n("bounced"))}</div><div class="l">Failed / bounced</div></div>
      ${n("unknown") ? `<div class="card"><div class="n">${fmt(n("unknown"))}</div><div class="l">Not sure</div></div>` : ""}
      ${n("queued") + n("sending") ? `<div class="card"><div class="n">${fmt(n("queued") + n("sending"))}</div><div class="l">Still to send</div></div>` : ""}
    </div>
    ${(r.links || []).length ? `<h2>Links people clicked</h2><table class="rp-links"><thead><tr><th>Link</th><th>People</th><th>Clicks</th></tr></thead><tbody>
      ${r.links.map((l) => `<tr><td><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.url.replace(/^https?:\/\//, ""))}</a></td><td>${fmt(l.people)}</td><td>${fmt(l.clicks)}</td></tr>`).join("")}</tbody></table>` : ""}
    <div id="rpUnknown"></div>
    <div class="row" style="margin-top:20px">
      <div class="seg" id="rpFilter">${[["all", "All"], ["sent", "Sent"], ["opened", "Opened"], ["notopened", "Not opened"], ...(r.clicks_tracked ? [["clicked", "Clicked"], ["unsub", "Unsubscribed"]] : []), ["failed", "Failed"], ["unknown", "Not sure"], ["queued", "Still to send"]].map(([k, l]) => `<button data-f="${k}" class="${k === "all" ? "on" : ""}">${l}</button>`).join("")}</div>
      <input type="search" id="rpQ" placeholder="Search email or name" size="26">
    </div>
    <table><thead><tr><th>Email</th><th>Name</th><th>Lang</th><th>Status</th><th>Sent</th><th>Opened</th><th>Opens</th>${r.clicks_tracked ? "<th>Clicks</th>" : ""}</tr></thead><tbody id="rpRows"></tbody></table>
    <p class="muted" style="font-size:13px;margin-top:16px">${r.opens_tracked ? "Opens are counted when the email's images load. Some apps block images, so real opens are higher; Apple Mail loads images for privacy, which can count an open the reader didn't make. Emails sent before open tracking started show no opens." : "Open tracking isn't switched on in the database yet."}</p>`;
  const draw = () => {
    const ql = q.toLowerCase();
    const shown = rows.filter((x) => {
      if (ql && !(`${x.email} ${x.name || ""}`.toLowerCase().includes(ql))) return false;
      if (filter === "all") return true;
      if (filter === "opened") return !!x.opened_at;
      if (filter === "clicked") return !!x.first_click_at;
      if (filter === "unsub") return !!x.unsubscribed_at;
      if (filter === "notopened") return x.status === "sent" && !x.opened_at;
      if (filter === "failed") return ["failed", "bounced", "complained"].includes(x.status);
      if (filter === "queued") return ["queued", "sending"].includes(x.status);
      return x.status === filter;
    });
    $("#rpRows").innerHTML = shown.map((x) => `<tr>
      <td>${esc(x.email)}</td><td>${esc(x.name || "")}</td><td>${esc(x.lang || "")}</td>
      <td><span class="pill ${x.status === "sent" ? "st-active" : ["failed", "bounced", "complained", "unknown"].includes(x.status) ? "st-bounced" : ""}" title="${esc(x.error || "")}">${esc(STATUS_LABEL[x.status] || x.status)}</span></td>
      <td class="muted">${when(x.sent_at)}</td><td>${x.opened_at ? when(x.opened_at) : `<span class="muted">${x.status === "sent" ? "not yet" : ""}</span>`}</td><td>${x.open_count || ""}</td>${r.clicks_tracked ? `<td>${x.click_count || ""}${x.unsubscribed_at ? ` <span class="pill st-bounced">unsubscribed</span>` : ""}</td>` : ""}</tr>`).join("")
      || `<tr><td colspan="8" class="muted">Nobody here.</td></tr>`;
  };
  draw();
  $("#rpFilter").onclick = (e) => { const b = e.target.closest("[data-f]"); if (!b) return; filter = b.dataset.f; $$("#rpFilter button").forEach((x) => x.classList.toggle("on", x === b)); draw(); };
  $("#rpQ").oninput = (e) => { q = e.target.value; draw(); };
  $("#rpBack").onclick = (e) => { e.preventDefault(); loadList(); };
  $("#rpRefresh").onclick = () => showReport(id);
  $("#rpOpen").onclick = () => openEmail(id);
  $("#rpCsv").onclick = () => {
    const qq = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["email,name,lang,status,sent_at,opened_at,opens,first_click_at,clicks,unsubscribed_at,error", ...rows.map((x) => [x.email, x.name, x.lang, STATUS_LABEL[x.status] || x.status, x.sent_at, x.opened_at, x.open_count, x.first_click_at, x.click_count, x.unsubscribed_at, x.error].map(qq).join(","))].join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `wondercabinet-email-report-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  };
  if (p.unknown) {
    $("#rpUnknown").innerHTML = `<div class="cm-banner warn" style="margin-top:16px">
      <b>${fmt(p.unknown)} ${p.unknown === 1 ? "person" : "people"}: not sure if it was delivered.</b> The send was cut off before their result was saved, so it may or may not have reached them. That's why this email still says it's sending. Choose what to do; nobody is emailed until you do.
      <div class="row" style="margin-top:10px"><button class="b ghost" data-resolve="mark_sent">Count them as sent (send nothing)</button><button class="b ghost" data-resolve="resend">Send to them again (some may get it twice)</button></div></div>`;
    $("#rpUnknown").onclick = async (e) => {
      const b = e.target.closest("[data-resolve]"); if (!b) return;
      if (b.dataset.resolve === "resend" && !confirm(`Put these ${p.unknown} people back in the queue? You'll then press Send in the email to send to them, and anyone who already got it will get it twice.`)) return;
      b.disabled = true;
      try {
        const out = await sendApi({ issue: id, mode: "resolve", confirm: id, action: b.dataset.resolve });
        toast(b.dataset.resolve === "resend" ? `${fmt(out.changed)} back in the queue. Open the email and press Send.` : `${fmt(out.changed)} counted as sent.`);
        showReport(id);
      } catch (err) { toast(err.message); b.disabled = false; }
    };
  }
}

function newEmail() {
  const m = modal(`<h2>New email</h2><p class="muted">Pick a starting point. You can change everything afterwards.</p>
    <div class="tpl-grid">${Object.entries(TEMPLATES).map(([k, t]) => `<button data-tpl="${k}"><b>${t.name}</b><span>${t.desc}</span></button>`).join("")}</div>
    <div class="btns"><button class="b ghost" data-close>Cancel</button></div>`);
  m.onclick = async (e) => {
    const b = e.target.closest("[data-tpl]"); if (!b) return;
    const t = TEMPLATES[b.dataset.tpl];
    b.disabled = true;
    const st = { type: "style", ...DEFAULT_DESIGN, ...(t.style || {}) };
    try {
      const row = await admin("issue_save", { title: `${t.name} · ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, body_en: [st, ...t.blocks()], body_ar: [] });
      m.remove(); openEmail(row.id, row);
    } catch (err) { toast(err.message); b.disabled = false; }
  };
}

function modal(html) {
  const m = h(`<div class="cm-modal" role="dialog" aria-modal="true"><div>${html}</div></div>`);
  document.body.append(m);
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  const f = m.querySelector("input,button.b:not(.ghost)"); if (f) setTimeout(() => f.focus(), 30);
  return m;
}

// ── composer ────────────────────────────────────────────────────────────
async function openEmail(id, row) {
  try {
    if (!lists.length) lists = await admin("lists");
    issue = row || await admin("issue_get", { id });
  } catch (e) { return toast(e.message); }
  if (!Array.isArray(issue.body_en)) issue.body_en = [];
  if (!Array.isArray(issue.body_ar)) issue.body_ar = [];
  lang = "en"; sel = -1; tab = "content"; dirty = false; undo = []; redo = []; lastSaved = new Date(issue.updated_at);
  baseline = JSON.stringify(pick(issue)); lastChange = 0; justSnapped = false;
  history.replaceState(null, "", `#email=${issue.id}`);
  buildShell();
  renderAll();
}

function closeComposer(quiet) {
  if (dirty) save();
  $("#composer").classList.add("hide");
  $("#composer").innerHTML = "";
  document.body.style.overflow = "";
  history.replaceState(null, "", location.pathname);
  issue = null;
  if (!quiet) loadList();
}

function buildShell() {
  const c = $("#composer");
  document.body.style.overflow = "hidden";
  c.classList.remove("hide");
  c.innerHTML = `
  <div class="cm-top">
    <button class="ibtn" id="cmBack" title="Back to emails">← Emails</button>
    <div class="grow"><input class="cm-name" id="cmName" aria-label="Email name (only you see this)" maxlength="200"></div>
    <span class="cm-saved muted" id="cmSaved"></span>
    <button class="ibtn" id="cmUndo" title="Undo (Ctrl+Z)">↶</button><button class="ibtn" id="cmRedo" title="Redo (Ctrl+Shift+Z)">↷</button>
    <div class="seg" id="cmLang"><button data-l="en">English</button><button data-l="ar">العربية</button></div>
    <button class="b ghost only-narrow" id="cmFlip">Preview</button>
    <button class="b ghost hide" id="cmReport">Report</button>
    <button class="b ghost" id="cmTest">Send a test</button>
    <button class="b" id="cmSend">Send…</button>
  </div>
  <div class="cm-body" id="cmBody">
    <div class="cm-left">
      <div class="cm-tabs" id="cmTabs"><button data-t="content">Content</button><button data-t="design">Design</button><button data-t="settings">Settings</button></div>
      <div class="cm-scroll" id="cmEdit"></div>
    </div>
    <div class="cm-right">
      <div class="pv-bar">
        <div class="seg" id="cmDev"><button data-d="desktop">Desktop</button><button data-d="mobile">Mobile</button><button data-d="text">Plain text</button></div>
        <span class="grow"></span>
        <label class="muted" style="font-size:13px">Languages <select id="cmLangs" style="padding:4px 6px;font-size:13px"><option value="own">Each person gets their language</option><option value="both">Both languages in one email</option></select></label>
      </div>
      <div id="pvNote"></div>
      <div class="pv-stage"><div class="pv-mail" id="pvMail">
        <div class="pv-inbox"><div class="from"><b>Wonder Cabinet</b><span class="muted">now</span></div><div class="subj" id="pvSubj"></div><div class="pre" id="pvPre"></div></div>
        <iframe id="pvFrame" title="Email preview" sandbox="allow-same-origin allow-popups"></iframe>
        <pre class="pv-text hide" id="pvText"></pre>
      </div></div>
    </div>
  </div>`;
  $("#cmBack").onclick = closeComposer;
  $("#cmName").oninput = (e) => { issue.title = e.target.value; changed(false); };
  $("#cmUndo").onclick = doUndo; $("#cmRedo").onclick = doRedo;
  $("#cmLang").onclick = (e) => { const b = e.target.closest("[data-l]"); if (b) { lang = b.dataset.l; sel = -1; renderAll(); } };
  $("#cmTabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { tab = b.dataset.t; renderEditor(); } };
  $("#cmDev").onclick = (e) => { const b = e.target.closest("[data-d]"); if (b) { device = b.dataset.d; renderPreview(true); } };
  $("#cmFlip").onclick = () => { const b = $("#cmBody"); b.classList.toggle("show-preview"); $("#cmFlip").textContent = b.classList.contains("show-preview") ? "Edit" : "Preview"; };
  $("#cmTest").onclick = testModal;
  $("#cmReport").onclick = () => showReport(issue.id);
  $("#cmLangs").onchange = (e) => setLangs(e.target.value);
  $("#cmSend").onclick = sendModal;
}

function renderAll() {
  if (readOnly()) sel = -1;
  renderSaved();
  $("#cmName").value = issue.title || "";
  $("#cmName").disabled = readOnly();
  $$("#cmLang button").forEach((b) => b.classList.toggle("on", b.dataset.l === lang));
  renderEditor();
  renderPreview(true);
  renderSaved();
  $("#cmReport").classList.toggle("hide", issue.status === "draft");
  $("#cmSend").textContent = issue.status === "sending" ? "Continue sending…" : "Send…";
  $("#cmSend").disabled = issue.status === "sent" || issue.status === "cancelled";
}

// ── editor pane ─────────────────────────────────────────────────────────
function renderEditor() {
  $$("#cmTabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  $("#cmUndo").disabled = !undo.length || readOnly(); $("#cmRedo").disabled = !redo.length || readOnly();
  const ed = $("#cmEdit");
  const scroll = ed.scrollTop;
  ed.innerHTML = "";
  if (readOnly()) {
    ed.append(h(`<div class="cm-banner warn">This email is <b>${issue.status}</b>${issue.sent_at ? ` (${new Date(issue.sent_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })})` : ""}, so it can't be changed. <a href="#" id="cmDupRO">Duplicate it</a> to make a new version.</div>`));
    $("#cmDupRO", ed).onclick = async (e) => { e.preventDefault(); const r = await admin("issue_duplicate", { id: issue.id }); openEmail(r.id); };
  }
  if (tab === "content") renderContent(ed);
  if (tab === "design") renderDesign(ed);
  if (tab === "settings") renderSettings(ed);
  ed.scrollTop = scroll;
}

function renderContent(ed) {
  const ro = readOnly();
  const rtl = lang === "ar";
  if (rtl && !content().length && !ro) {
    ed.append(h(`<div><div class="cm-banner">There's no Arabic version yet, so Arabic subscribers will get the English email.</div>
      <div class="row"><button class="b" id="arCopy">Start from the English layout</button><button class="b ghost" id="arBlank">Start blank</button></div></div>`));
    $("#arCopy").onclick = () => { snapshot(); issue.body_ar = clone(issue.body_en); if (!issue.subject_ar) issue.subject_ar = ""; changed(); renderAll(); toast("Copied. Now replace the English text with Arabic."); };
    $("#arBlank").onclick = () => { snapshot(); const st = (issue.body_en || []).find((b) => b.type === "style"); issue.body_ar = [...(st ? [clone(st)] : []), TYPES.rich.make()]; changed(); renderAll(); };
    return;
  }
  const sKey = `subject_${lang}`, pKey = `preheader_${lang}`;
  const meta = h(`<div>
    <div class="cm-field"><label>Subject line <span class="cm-count" id="sCount"></span></label><input type="text" id="cmSubj" dir="${rtl ? "rtl" : "ltr"}" maxlength="300" placeholder="${rtl ? "عنوان الرسالة" : "What people see in their inbox"}"></div>
    <div class="cm-field"><label>Preview text <span class="cm-count" id="pCount"></span></label><input type="text" id="cmPre" dir="${rtl ? "rtl" : "ltr"}" maxlength="300" placeholder="${rtl ? "سطر يظهر بعد العنوان" : "The grey line shown after the subject"}"><div class="hint">Shown next to the subject in most inboxes. Around 40–90 characters works best.</div></div>
  </div>`);
  ed.append(meta);
  const subj = $("#cmSubj", meta), pre = $("#cmPre", meta);
  subj.value = issue[sKey] || ""; pre.value = issue[pKey] || "";
  subj.disabled = pre.disabled = ro;
  const counts = () => { $("#sCount", meta).textContent = `${subj.value.length} characters${subj.value.length > 60 ? " · may be cut off on phones" : ""}`; $("#pCount", meta).textContent = `${pre.value.length} characters`; };
  counts();
  subj.oninput = () => { issue[sKey] = subj.value; counts(); changed(); };
  pre.oninput = () => { issue[pKey] = pre.value; counts(); changed(); };

  if (!ro) ed.append(toolbar());
  const d = design();
  const cv = h(`<div class="cv" dir="${rtl ? "rtl" : "ltr"}" id="cv"></div>`);
  cv.style.setProperty("--cv-bg", d.bg); cv.style.setProperty("--cv-panel", d.panel); cv.style.setProperty("--cv-ink", d.ink);
  cv.style.setProperty("--cv-link", d.link); cv.style.setProperty("--cv-font", rtl ? AR_FONTS[d.arFont] : FONTS[d.font]); cv.style.setProperty("--cv-size", `${rtl ? d.size + 2 : d.size}px`);
  // headings inside rich text use the design's heading style, as in the email
  const hx = (l) => { const x = headingCss(d.heading, l, d, rtl); return `font-family:${x.family};${x.css}`; };
  cv.append(h(`<style>${[1, 2, 3].map((l) => `#cv .rich h${l}{${hx(l)}}`).join("")}</style>`));
  const items = content();
  items.forEach((b, i) => {
    if (!ro) cv.append(addRow(i));
    cv.append(blockEl(b, i, ro));
  });
  if (!ro && items.length) cv.append(addRow(items.length));
  ed.append(cv);
  if (!ro) {
    const add = h(`<div class="add-end"><button class="b ghost" aria-haspopup="menu">${PLUS_SVG}<span>Add block</span></button></div>`);
    add.firstElementChild.onclick = (e) => { e.stopPropagation(); blockMenu(e.currentTarget, items.length); };
    ed.append(add);
  }
  if (!items.length) cv.append(h(`<p class="muted" style="padding:20px 32px">Empty. Use “Add block” below to start.</p>`));
}

function addRow(i) {
  const r = h(`<div class="add-row"><button title="Add a block here" aria-label="Add a block here" aria-haspopup="menu">+</button></div>`);
  r.firstElementChild.onclick = (e) => { e.stopPropagation(); blockMenu(e.currentTarget, i); };
  return r;
}

// ── add-block menu: opens right under the + that was clicked ─────────────
const PLUS_SVG = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2v12M2 8h12" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>`;
const ICONS = {
  heading: `<path d="M5 4v12M15 4v12M5 10h10" />`,
  rich: `<path d="M3 5h14M3 9h14M3 13h10M3 17h7" />`,
  image: `<rect x="2.5" y="4" width="15" height="12" rx="1"/><circle cx="7" cy="8.5" r="1.4"/><path d="M3 15l4.5-4.5 3 3 2.5-2.5 4.5 4.5" />`,
  button: `<rect x="2.5" y="6" width="15" height="8" rx="4"/><path d="M7 10h6" />`,
  event: `<rect x="3" y="4.5" width="14" height="12.5" rx="1"/><path d="M3 8.5h14M7 2.5v4M13 2.5v4" />`,
  divider: `<path d="M2.5 10h15" /><path d="M6 6h8M6 14h8" stroke-opacity=".35"/>`,
  spacer: `<path d="M10 3v14M7 6l3-3 3 3M7 14l3 3 3-3" />`,
};
let menuClose = null;
function blockMenu(anchor, at) {
  if (menuClose) { const same = menuClose.anchor === anchor; menuClose(); if (same) return; }
  const kinds = Object.entries(TYPES).filter(([, t]) => !t.hidden);
  const m = h(`<div class="blk-menu" role="menu" aria-label="Add a block"${lang === "ar" ? ' data-rtl="1"' : ""}>
    <div class="bm-head">Add a block</div>
    <div class="bm-list">${kinds.map(([k, t]) => `<button role="menuitem" data-k="${k}"><span class="bm-ic"><svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ""}</svg></span><span class="bm-tx"><b>${t.label}</b><small>${t.desc || ""}</small></span></button>`).join("")}</div>
  </div>`);
  document.body.append(m);
  anchor.classList.add("open"); anchor.setAttribute("aria-expanded", "true");
  const place = () => {
    const r = anchor.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
    const w = Math.min(280, vw - 16);
    m.style.width = `${w}px`;
    // centred under the + (start-aligned under a wide button), kept on screen
    const wide = r.width > 40;
    let left = wide ? (lang === "ar" ? r.right - w : r.left) : r.left + r.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const below = vh - r.bottom - 12, above = r.top - 12;
    const up = below < 180 && above > below;
    const room = Math.max(160, Math.min(360, up ? above : below));
    m.querySelector(".bm-list").style.maxHeight = `${room - 34}px`;
    m.style.left = `${left}px`;
    m.style.top = up ? "" : `${r.bottom + 6}px`;
    m.style.bottom = up ? `${vh - r.top + 6}px` : "";
    m.classList.toggle("up", up);
    // the little arrow points at the +
    m.style.setProperty("--ax", `${Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left))}px`);
  };
  place();
  const btns = $$("[data-k]", m);
  const focusAt = (n) => btns[(n + btns.length) % btns.length].focus({ preventScroll: false });
  focusAt(0);
  const close = (refocus) => {
    m.remove(); anchor.classList.remove("open"); anchor.removeAttribute("aria-expanded");
    document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", key, true);
    removeEventListener("resize", close); scroller && scroller.removeEventListener("scroll", close);
    menuClose = null;
    if (refocus && anchor.isConnected) anchor.focus();
  };
  const outside = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => {
    const i = btns.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); focusAt(i + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusAt(i - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusAt(0); }
    else if (e.key === "End") { e.preventDefault(); focusAt(-1); }
    else if (e.key === "Tab") close();
  };
  const scroller = anchor.closest(".cm-scroll");
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", key, true);
  addEventListener("resize", close);
  if (scroller) scroller.addEventListener("scroll", close, { passive: true });
  m.onclick = (ev) => { const b = ev.target.closest("[data-k]"); if (b) { close(); insertBlock(at, b.dataset.k); } };
  menuClose = close; menuClose.anchor = anchor;
}

const ALIGN_OPTS = (cur, withDefault = true) => `${withDefault ? `<option value="" ${!cur ? "selected" : ""}>Start</option>` : ""}${["left", "center", "right"].map((a) => `<option ${cur === a ? "selected" : ""}>${a}</option>`).join("")}`;

function blockEl(b, i, ro) {
  const el = h(`<div class="blk${i === sel ? " sel" : ""}" data-i="${i}"></div>`);
  if (!ro) {
    const tools = h(`<div class="blk-tools"><span draggable="true" title="Drag to move">⠿ ${TYPES[b.type] ? TYPES[b.type].label : b.type}</span><button data-a="up" title="Move up">↑</button><button data-a="down" title="Move down">↓</button><button data-a="dup" title="Duplicate">⧉</button><button data-a="del" title="Delete">✕</button></div>`);
    tools.onclick = (e) => { const a = e.target.closest("[data-a]"); if (a) { e.stopPropagation(); blockAction(i, a.dataset.a); } };
    const handle = tools.firstElementChild;
    handle.ondragstart = (e) => { e.dataTransfer.setData("text/x-blk", String(i)); e.dataTransfer.effectAllowed = "move"; el.classList.add("dragging"); };
    handle.ondragend = () => el.classList.remove("dragging");
    el.append(tools);
    el.ondragover = (e) => {
      if (!e.dataTransfer.types.includes("text/x-blk")) return;
      e.preventDefault();
      const after = e.offsetY > el.offsetHeight / 2;
      el.classList.toggle("drop-after", after); el.classList.toggle("drop-before", !after);
    };
    el.ondragleave = () => el.classList.remove("drop-after", "drop-before");
    el.ondrop = (e) => {
      e.preventDefault();
      const from = +e.dataTransfer.getData("text/x-blk");
      const after = el.classList.contains("drop-after");
      el.classList.remove("drop-after", "drop-before");
      let to = i + (after ? 1 : 0);
      if (from < to) to--;
      if (from !== to) moveBlock(from, to);
    };
    el.addEventListener("mousedown", () => { if (sel !== i) select(i); });
    el.addEventListener("focusin", () => { if (sel !== i) select(i); });
  }
  const d = design();
  const al = (a, dflt) => (a || dflt);
  const edit = ro ? "false" : "true";
  switch (b.type) {
    case "heading": {
      const hs = headingCss(headingStyleOf(b, d), b.level, d, lang === "ar");
      const hd = h(`<div class="hd" contenteditable="${ro ? "false" : "plaintext-only"}" data-ph="Heading"></div>`);
      hd.style.cssText = `font-family:${hs.family};${hs.css};text-align:${al(b.align, "start")};${b.color ? `color:${b.color}` : ""}`;
      hd.textContent = b.text || "";
      hd.oninput = () => { b.text = hd.innerText.replace(/\n+$/, ""); changed(); };
      hd.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); insertBlock(i + 1, "rich", true); } };
      el.append(hd);
      if (i === sel && !ro) el.append(props(`
        <label>Size <select data-p="level"><option value="1">Large</option><option value="2">Medium</option><option value="3">Small</option></select></label>
        <label>Style <select data-p="style"><option value="">Same as Design (${esc(HEADING_STYLES[d.heading].label)})</option>${Object.entries(HEADING_STYLES).map(([k, v]) => `<option value="${k}" ${headingStyleOf(b, { heading: "" }) === k && (b.style || b.font) ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></label>
        <label>Align <select data-p="align">${ALIGN_OPTS(b.align)}</select></label>
        <label>Colour <input type="color" data-p="color" value="${esc(b.color || d.ink)}"></label>
        ${b.color ? `<button class="ibtn" data-reset="color">Reset colour</button>` : ""}`, b, true));
      break;
    }
    case "rich": {
      const r = h(`<div class="rich" contenteditable="${edit}" data-ph="Write something…"></div>`);
      r.innerHTML = cleanRich(b.html);
      if (!r.innerHTML) r.innerHTML = "<p><br></p>";
      r.oninput = () => { b.html = cleanRich(r.innerHTML); changed(); };
      r.onpaste = (e) => {
        e.preventDefault();
        const html = e.clipboardData.getData("text/html");
        const text = e.clipboardData.getData("text/plain");
        const clean = html ? cleanRich(html.replace(/<(h1|h2|h3|h4)[^>]*>/gi, "<p><strong>").replace(/<\/(h1|h2|h3|h4)>/gi, "</strong></p>"))
          : text.split(/\r?\n\r?\n/).map((p) => `<p>${esc(p).replace(/\r?\n/g, "<br>")}</p>`).join("");
        document.execCommand("insertHTML", false, clean);
      };
      r.onfocus = () => setToolbar(true);
      r.onblur = () => setTimeout(() => { if (!document.activeElement || !document.activeElement.closest(".rich")) setToolbar(false); }, 150);
      r.onkeyup = r.onmouseup = updateToolbarState;
      el.append(r);
      break;
    }
    case "text": {
      const t = h(`<textarea ${ro ? "disabled" : ""}></textarea>`); t.value = b.text || "";
      t.oninput = () => { b.text = t.value; changed(); };
      el.append(t);
      if (i === sel && !ro) {
        const p = props(`<span class="muted">Older plain-text block.</span><button class="ibtn" data-conv>Turn into rich text</button>`, b, false);
        p.querySelector("[data-conv]").onclick = () => {
          snapshot();
          content()[i] = { type: "rich", html: String(b.text || "").split(/\n\s*\n/).map((x) => `<p>${esc(x).replace(/\n/g, "<br>")}</p>`).join("") };
          setContent(content().slice()); changed(); renderEditor();
        };
        el.append(p);
      }
      break;
    }
    case "image": {
      const wrap = h(`<div style="text-align:${b.align || "center"}"></div>`);
      if (b.src) {
        const img = h(`<img class="pv" alt="">`); img.src = b.src; img.alt = b.alt || "";
        img.style.width = `${b.width || 100}%`; img.style.display = "inline-block";
        wrap.append(img);
        if (b.caption) wrap.append(h(`<div style="font-size:.85em;opacity:.8;padding-top:6px">${esc(b.caption)}</div>`));
      } else {
        wrap.append(h(`<div class="img-ph">${ro ? "No image" : "Drop an image here, or choose one below"}</div>`));
      }
      if (!ro) {
        wrap.ondragover = (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); };
        wrap.ondrop = (e) => { const f = e.dataTransfer.files[0]; if (f) { e.preventDefault(); e.stopPropagation(); uploadInto(b, f); } };
      }
      el.append(wrap);
      if (i === sel && !ro) {
        const p = props(`
          <label class="b ghost" style="cursor:pointer;padding:5px 10px">Upload image<input type="file" accept="image/*" hidden data-up></label>
          <label>or URL <input type="text" class="wide" data-p="src" placeholder="https://…" value="${esc(b.src)}"></label>
          <label>Description (alt) <input type="text" data-p="alt" value="${esc(b.alt)}" placeholder="For screen readers & blocked images"></label>
          <label>Link <input type="text" class="wide" data-p="href" value="${esc(b.href)}" placeholder="https://… (optional)"></label>
          <label>Caption <input type="text" data-p="caption" value="${esc(b.caption)}"></label>
          <label>Width <input type="range" min="10" max="100" step="5" data-p="width" value="${b.width || 100}"><span data-w>${b.width || 100}%</span></label>
          <label>Align <select data-p="align">${ALIGN_OPTS(b.align || "center", false)}</select></label>
          <label><input type="checkbox" data-p="bleed" ${b.bleed ? "checked" : ""}> Edge to edge</label>
          <span class="muted" data-upmsg></span>`, b, true);
        p.querySelector("[data-up]").onchange = (e) => { const f = e.target.files[0]; if (f) uploadInto(b, f); };
        p.querySelector("[data-p=width]").addEventListener("input", (e) => (p.querySelector("[data-w]").textContent = `${e.target.value}%`));
        el.append(p);
      }
      break;
    }
    case "button": {
      const wrap = h(`<div style="text-align:${al(b.align, "start")}"></div>`);
      const btn = h(`<span class="btn-pv" contenteditable="${ro ? "false" : "plaintext-only"}" data-ph="Button text"></span>`);
      btn.textContent = b.text || "";
      btn.style.background = b.bg || d.ink; btn.style.color = b.color || d.panel; btn.style.borderRadius = `${b.radius || 0}px`;
      if (b.full) { btn.style.display = "block"; btn.style.textAlign = "center"; }
      btn.oninput = () => { b.text = btn.innerText.replace(/\n/g, " "); changed(); };
      btn.onkeydown = (e) => { if (e.key === "Enter") e.preventDefault(); };
      wrap.append(btn); el.append(wrap);
      if (i === sel && !ro) el.append(props(`
        <label>Link <input type="text" class="wide" data-p="href" value="${esc(b.href)}" placeholder="https://…"></label>
        <label>Align <select data-p="align">${ALIGN_OPTS(b.align)}</select></label>
        <label>Button <input type="color" data-p="bg" value="${esc(b.bg || d.ink)}"></label>
        <label>Text <input type="color" data-p="color" value="${esc(b.color || d.panel)}"></label>
        <label>Corners <input type="range" min="0" max="30" data-p="radius" value="${b.radius || 0}"></label>
        <label><input type="checkbox" data-p="full" ${b.full ? "checked" : ""}> Full width</label>
        ${!/^(https?:|mailto:|tel:)/i.test(b.href || "") ? `<span class="warn">Add a link starting with https:// or the button won't show.</span>` : ""}`, b, true));
      break;
    }
    case "event": {
      const ev = h(`<div class="ev">
        <div class="ev-title" contenteditable="${ro ? "false" : "plaintext-only"}" data-f="title" data-ph="Event title"></div>
        <div class="small" contenteditable="${ro ? "false" : "plaintext-only"}" data-f="when" data-ph="When — e.g. Thursday 18 December · 19:00"></div>
        <div class="small" contenteditable="${ro ? "false" : "plaintext-only"}" data-f="where" data-ph="Where"></div></div>`);
      $$("[data-f]", ev).forEach((f) => {
        f.textContent = b[f.dataset.f] || "";
        f.oninput = () => { b[f.dataset.f] = f.innerText.replace(/\n/g, " ").trim(); changed(); };
        f.onkeydown = (e) => { if (e.key === "Enter") e.preventDefault(); };
      });
      el.append(ev);
      if (i === sel && !ro) el.append(props(`<label>Link <input type="text" class="wide" data-p="href" value="${esc(b.href)}" placeholder="https://wondercabinet.space/events/…"></label>`, b, false));
      break;
    }
    case "divider": {
      el.append(h(`<div style="padding:8px 0"><div style="border-top:${b.thickness || 1}px ${b.style || "solid"} ${esc(b.color || d.ink)}"></div></div>`));
      if (i === sel && !ro) el.append(props(`
        <label>Colour <input type="color" data-p="color" value="${esc(b.color || d.ink)}"></label>
        <label>Thickness <input type="range" min="1" max="8" data-p="thickness" value="${b.thickness || 1}"></label>
        <label>Style <select data-p="style">${["solid", "dashed", "dotted"].map((s) => `<option ${b.style === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>`, b, true));
      break;
    }
    case "spacer": {
      el.append(h(`<div class="spc" style="height:${b.height || 32}px">${b.height || 32}px</div>`));
      if (i === sel && !ro) el.append(props(`<label>Height <input type="range" min="4" max="160" step="4" data-p="height" value="${b.height || 32}"></label>`, b, true));
      break;
    }
    default:
      el.append(h(`<div class="muted">Unknown block “${esc(b.type)}”</div>`));
  }
  return el;
}

// a settings strip; inputs with data-p write to the block
function props(html, b, rerender) {
  const p = h(`<div class="props">${html}</div>`);
  $$("[data-p]", p).forEach((inp) => {
    const k = inp.dataset.p;
    if (inp.tagName === "SELECT" && b[k] != null && b[k] !== "") inp.value = String(b[k]);
    const apply = (final) => {
      let v = inp.type === "checkbox" ? inp.checked : inp.value;
      if (["level", "width", "thickness", "height", "radius"].includes(k)) v = Number(v);
      if (b[k] === v) return;
      if (final) snapshot();
      b[k] = v;
      if (k === "style") { delete b.font; if (!v) delete b.style; }
      changed();
      if (rerender && final) rerenderBlock();
    };
    inp.addEventListener("input", () => apply(inp.type !== "text" && inp.type !== "range" && inp.type !== "color"));
    inp.addEventListener("change", () => { if (inp.type === "text" || inp.type === "range" || inp.type === "color") rerenderBlock(); });
  });
  $$("[data-reset]", p).forEach((r) => (r.onclick = () => { snapshot(); delete b[r.dataset.reset]; changed(); rerenderBlock(); }));
  p.addEventListener("mousedown", (e) => e.stopPropagation());
  return p;
}
function rerenderBlock() {
  const old = $(`#cv .blk[data-i="${sel}"]`);
  if (!old) return renderEditor();
  const nu = blockEl(content()[sel], sel, readOnly());
  old.replaceWith(nu);
}

function select(i) {
  sel = i;
  $$("#cv .blk").forEach((b) => {
    b.classList.toggle("sel", +b.dataset.i === i);
    const p = b.querySelector(":scope > .props"); if (p) p.remove();
  });
  const cur = $(`#cv .blk[data-i="${i}"]`);
  if (cur && content()[i]) { const pr = blockEl(content()[i], i, readOnly()).querySelector(":scope > .props"); if (pr) cur.append(pr); }
}

function insertBlock(at, type, focus = true) {
  snapshot();
  const arr = content().slice();
  arr.splice(at, 0, TYPES[type].make());
  setContent(arr); sel = at; changed(); renderEditor();
  if (focus) {
    const el = $(`#cv .blk[data-i="${at}"]`);
    const f = el && el.querySelector("[contenteditable=true],[contenteditable=plaintext-only]");
    if (f) { f.focus(); placeCaretEnd(f); }
    if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}
function blockAction(i, a) {
  const arr = content().slice();
  snapshot();
  if (a === "up" && i > 0) { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; sel = i - 1; }
  else if (a === "down" && i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; sel = i + 1; }
  else if (a === "dup") { arr.splice(i + 1, 0, clone(arr[i])); sel = i + 1; }
  else if (a === "del") { arr.splice(i, 1); sel = -1; }
  else { undo.pop(); return; }
  setContent(arr); changed(); renderEditor();
}
function moveBlock(from, to) {
  snapshot();
  const arr = content().slice();
  const [b] = arr.splice(from, 1); arr.splice(to, 0, b);
  setContent(arr); sel = to; changed(); renderEditor();
}
function placeCaretEnd(el) {
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}

// ── image upload ────────────────────────────────────────────────────────
async function uploadInto(b, file) {
  const msg = $("[data-upmsg]");
  const say = (t) => { if (msg) msg.textContent = t; else toast(t); };
  if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) return say("Use a JPG, PNG, GIF or WebP image.");
  say("Uploading…");
  try {
    let blob = file, type = file.type;
    if (type !== "image/gif") ({ blob, type } = await shrink(file));
    if (blob.size > 3_100_000) return say("That image is too big even after resizing. Try a smaller one.");
    const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
    const r = await admin("image_upload", { name: file.name, type, data });
    snapshot();
    b.src = r.url;
    if (!b.alt) b.alt = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ");
    changed(); rerenderBlock(); toast("Image uploaded.");
  } catch (e) { say(`Upload failed: ${e.message}`); }
}
// resize to at most 1600px wide (twice the email width, sharp on retina screens)
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / bmp.width);
  if (scale === 1 && file.size < 1_500_000) return { blob: file, type: file.type };
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise((res) => c.toBlob(res, type, 0.86));
  return { blob, type };
}

// ── rich text toolbar ───────────────────────────────────────────────────
function toolbar() {
  const t = h(`<div class="rt off" id="rt" aria-label="Text formatting">
    <select data-block title="Paragraph style"><option value="p">Paragraph</option><option value="h1">Title</option><option value="h2">Heading</option><option value="h3">Subheading</option><option value="blockquote">Quote</option></select>
    <select data-font title="Font"><option value="">Font</option>
      <optgroup label="English"><option value="Helvetica Neue">Helvetica Neue (website)</option><option value="Instrument Serif">Instrument Serif</option><option value="Georgia">Georgia</option><option value="Courier New">Courier</option></optgroup>
      <optgroup label="Arabic"><option value="Amiri">Amiri (website)</option><option value="Aref Ruqaa">Aref Ruqaa (calligraphy)</option><option value="Noto Naskh Arabic">Noto Naskh</option><option value="Tahoma">Tahoma (sans)</option></optgroup></select>
    <select data-size title="Text size"><option value="">Size</option><option value="13">Small</option><option value="16">Normal</option><option value="20">Large</option><option value="28">Huge</option></select>
    <span class="sep"></span>
    <button class="ibtn" data-c="bold" title="Bold (Ctrl+B)"><b>B</b></button>
    <button class="ibtn" data-c="italic" title="Italic (Ctrl+I)"><i>I</i></button>
    <button class="ibtn" data-c="underline" title="Underline (Ctrl+U)"><u>U</u></button>
    <button class="ibtn" data-c="strikeThrough" title="Strikethrough"><s>S</s></button>
    <label class="clr" title="Text colour">A<i id="rtFc" style="background:#1d24ff"></i><input type="color" data-color="foreColor" value="#1d24ff"></label>
    <label class="clr" title="Highlight">▇<i style="background:#fff36b"></i><input type="color" data-color="hiliteColor" value="#fff36b"></label>
    <span class="sep"></span>
    <button class="ibtn" data-c="insertUnorderedList" title="Bulleted list">•≡</button>
    <button class="ibtn" data-c="insertOrderedList" title="Numbered list">1≡</button>
    <button class="ibtn" data-c="justifyLeft" title="Align left">⇤</button>
    <button class="ibtn" data-c="justifyCenter" title="Centre">↔</button>
    <button class="ibtn" data-c="justifyRight" title="Align right">⇥</button>
    <span class="sep"></span>
    <button class="ibtn" data-link title="Add link (Ctrl+K)">🔗</button>
    <button class="ibtn" data-c="unlink" title="Remove link">⛓︎̸</button>
    <button class="ibtn" data-c="removeFormat" title="Clear formatting">⌫</button>
  </div>`);
  t.addEventListener("mousedown", (e) => { if (!e.target.closest("select,input")) e.preventDefault(); }); // keep the text selection
  t.onclick = (e) => {
    const c = e.target.closest("[data-c]"), l = e.target.closest("[data-link]");
    if (c) exec(c.dataset.c);
    if (l) addLink();
  };
  let saved = null;
  const keepSel = () => { const s = getSelection(); if (s.rangeCount) saved = s.getRangeAt(0).cloneRange(); };
  const restoreSel = () => { if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };
  $$("select,input", t).forEach((x) => x.addEventListener("mousedown", keepSel));
  $("[data-block]", t).onchange = (e) => { restoreSel(); exec("formatBlock", `<${e.target.value}>`); };
  $("[data-size]", t).onchange = (e) => { restoreSel(); fontSize(e.target.value); e.target.value = ""; };
  $("[data-font]", t).onchange = (e) => { restoreSel(); if (e.target.value) exec("fontName", e.target.value); e.target.value = ""; };
  $$("[data-color]", t).forEach((inp) => (inp.onchange = () => { restoreSel(); exec(inp.dataset.color, inp.value); inp.previousElementSibling.style.background = inp.value; }));
  return t;
}
function setToolbar(on) { const t = $("#rt"); if (t) t.classList.toggle("off", !on); }
function exec(cmd, val = null) {
  document.execCommand("styleWithCSS", false, cmd === "foreColor" || cmd === "hiliteColor" || cmd === "fontName");
  document.execCommand(cmd, false, val);
  const r = document.activeElement && document.activeElement.closest(".rich");
  if (r) r.dispatchEvent(new Event("input"));
  updateToolbarState();
}
function fontSize(px) {
  if (!px) return;
  document.execCommand("styleWithCSS", false, false);
  document.execCommand("fontSize", false, "7");
  const r = document.activeElement && document.activeElement.closest(".rich");
  if (!r) return;
  $$('font[size="7"]', r).forEach((f) => { const s = document.createElement("span"); s.style.fontSize = `${px}px`; s.innerHTML = f.innerHTML; f.replaceWith(s); });
  r.dispatchEvent(new Event("input"));
}
function addLink() {
  const s = getSelection();
  const range = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
  const cur = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest("a");
  let url = prompt("Link address (https://…, mailto: or tel:)", cur ? cur.getAttribute("href") : "https://");
  if (url == null) return;
  url = url.trim();
  if (url && !/^(https?:|mailto:|tel:)/i.test(url)) url = /@/.test(url) && !/\//.test(url) ? `mailto:${url}` : `https://${url}`;
  if (range) { s.removeAllRanges(); s.addRange(range); }
  if (!url) return exec("unlink");
  if (range && range.collapsed && !cur) exec("insertHTML", `<a href="${esc(url)}">${esc(url.replace(/^mailto:|^https?:\/\//, ""))}</a>`);
  else exec("createLink", url);
}
function updateToolbarState() {
  const t = $("#rt"); if (!t) return;
  for (const c of ["bold", "italic", "underline", "strikeThrough", "insertUnorderedList", "insertOrderedList"]) {
    const b = $(`[data-c="${c}"]`, t); if (b) b.classList.toggle("on", document.queryCommandState(c));
  }
  const blk = String(document.queryCommandValue("formatBlock") || "p").toLowerCase();
  $("[data-block]", t).value = ["h1", "h2", "h3", "blockquote"].includes(blk) ? blk : "p";
}
document.addEventListener("keydown", (e) => {
  if (!issue || $("#composer").classList.contains("hide")) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
  if (mod && e.key.toLowerCase() === "k" && document.activeElement.closest(".rich")) { e.preventDefault(); addLink(); }
  const typing = document.activeElement && document.activeElement.matches("input,textarea,select,[contenteditable=true],[contenteditable=plaintext-only]");
  if (mod && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
  if (!typing && sel >= 0 && (e.key === "Delete" || e.key === "Backspace") && !readOnly()) { e.preventDefault(); blockAction(sel, "del"); }
  if (e.key === "Escape") { $$(".cm-modal").forEach((m) => m.remove()); }
});

// ── design tab ──────────────────────────────────────────────────────────
function renderDesign(ed) {
  const d = design(), ro = readOnly();
  const w = h(`<div>
    <h2 style="margin-top:0">Colour sets</h2>
    <div class="swatches">${PALETTES.map((p, i) => `<button data-pal="${i}" ${ro ? "disabled" : ""}><i style="background:${p.bg}"></i><i style="background:${p.panel}"></i><i style="background:${p.ink}"></i>${p.name}</button>`).join("")}</div>
    <div class="dz">
      <div class="cm-field"><label>Page background</label><input type="color" data-d="bg" value="${d.bg}"></div>
      <div class="cm-field"><label>Email background</label><input type="color" data-d="panel" value="${d.panel}"></div>
      <div class="cm-field"><label>Text</label><input type="color" data-d="ink" value="${d.ink}"></div>
      <div class="cm-field"><label>Links</label><input type="color" data-d="link" value="${d.link}"></div>
      <div class="cm-field"><label>Headings</label><select data-d="heading">${Object.entries(HEADING_STYLES).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join("")}</select><div class="hint">Changing this restyles every heading.</div></div>
      <div class="cm-field"><label>Heading preview</label><div id="dzHead" style="padding:4px 0"></div></div>
      <div class="cm-field"><label>Body font (English)</label><select data-d="font">
        <option value="sans">Helvetica Neue (website)</option><option value="serif">Georgia</option><option value="display">Instrument Serif</option><option value="mono">Courier</option></select></div>
      <div class="cm-field"><label>Body font (Arabic)</label><select data-d="arFont">
        <option value="amiri">Amiri (website)</option><option value="naskh">Noto Naskh</option><option value="sans">Tahoma / Segoe (sans)</option><option value="ruqaa">Aref Ruqaa (calligraphy)</option></select></div>
      <div class="cm-field"><label>Text size</label><select data-d="size">${[14, 15, 16, 17, 18].map((s) => `<option value="${s}">${s}px</option>`).join("")}</select></div>
      <div class="cm-field"><label>Email width</label><select data-d="width">${[480, 520, 560, 600, 640].map((s) => `<option value="${s}">${s}px${s === 600 ? " (classic)" : ""}</option>`).join("")}</select></div>
      <div class="cm-field"><label>Header</label><label style="text-transform:none;letter-spacing:0;font-size:14px"><input type="checkbox" data-d="header" ${d.header ? "checked" : ""}> Show “Wonder Cabinet · مجلس العجب” at the top</label></div>
    </div>
    <p class="muted" style="font-size:13px;margin-top:18px">The fonts and heading styles come from the website (Helvetica Neue and Amiri, with Aref Ruqaa for calligraphy). The design is shared by the English and Arabic versions. Apple Mail and iPhone show the web fonts; Gmail and Outlook don't load web fonts, so there Instrument Serif shows as Georgia, Amiri as the phone's Arabic serif, and Helvetica Neue as Helvetica or Arial.</p>
  </div>`);
  $$("[data-d]", w).forEach((inp) => {
    const k = inp.dataset.d;
    if (inp.tagName === "SELECT") inp.value = String(d[k]);
    inp.disabled = ro;
    const apply = (final) => {
      if (final) snapshot();
      let v = inp.type === "checkbox" ? inp.checked : inp.value; if (k === "size" || k === "width") v = Number(v);
      setDesign({ [k]: v });
      if (k === "heading") for (const key of ["body_en", "body_ar"]) for (const b of issue[key] || []) if (b.type === "heading") { delete b.style; delete b.font; }
      changed(); headPreview();
    };
    inp.addEventListener("input", () => apply(inp.type !== "color"));
    inp.addEventListener("change", () => { if (inp.type === "color") snapshot(); });
  });
  const headPreview = () => {
    const dd = design();
    const en = headingCss(dd.heading, 2, dd, false), ar = headingCss(dd.heading, 2, dd, true);
    $("#dzHead", w).innerHTML = `<div style="font-family:${esc(en.family)};${en.css};color:${dd.ink}">Winter programme</div><div dir="rtl" style="font-family:${esc(ar.family)};${ar.css};color:${dd.ink}">البرنامج الشتوي</div>`;
  };
  headPreview();
  w.querySelector(".swatches").onclick = (e) => {
    const b = e.target.closest("[data-pal]"); if (!b) return;
    const { name, ...p } = PALETTES[+b.dataset.pal];
    snapshot(); setDesign(p); changed(); renderEditor();
  };
  ed.append(w);
}

// ── settings tab ────────────────────────────────────────────────────────
function renderSettings(ed) {
  const ro = readOnly();
  const w = h(`<div>
    <div class="cm-field"><label>Send to</label><div class="cm-lists" id="stList">
      <label class="row"><input type="checkbox" value=""> <b>Everyone who is subscribed</b></label>
      ${lists.map((l) => `<label class="row"><input type="checkbox" value="${l.id}"> ${esc(l.name)} <span class="muted">(${fmt(l.active)} active)</span></label>`).join("")}</div>
      <div class="hint">Pick one or more lists. Someone on more than one of them gets the email once. Unsubscribed, bounced and spam-complaint addresses are always left out.</div></div>
    <h2>Languages</h2>
    <label class="row" style="margin-bottom:6px"><input type="radio" name="stLangs" value="own"> Each person gets the email in their own language</label>
    <label class="row" style="margin-bottom:6px"><input type="radio" name="stLangs" value="both"> Everyone gets one email with both languages</label>
    <div class="row" id="stOrderRow" style="margin-left:24px"><label>Show first <select id="stOrder"><option value="en">English, then Arabic</option><option value="ar">Arabic, then English</option></select></label></div>
    <p class="muted" style="font-size:14px" id="stLangNote"></p>
    <h2>Arabic version</h2>
    <div class="row"><button class="b ghost" id="stCopy">Replace Arabic with the English layout</button><button class="b ghost" id="stClear">Remove the Arabic version</button></div>
    <h2>Details</h2>
    <table class="summary"><tr><td>Status</td><td><span class="pill st-${issue.status}">${issue.status}</span></td></tr>
    <tr><td>Created</td><td>${new Date(issue.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td></tr>
    <tr><td>Email id</td><td><code style="font-size:12px">${issue.id}</code></td></tr></table>
  </div>`);
  const ls = $("#stList", w);
  const showLists = () => { const ids = listIdsOf(issue); $$("input", ls).forEach((c) => { c.checked = c.value ? ids.includes(c.value) : !ids.length; c.disabled = ro; }); };
  showLists();
  const dz = design();
  $$('[name="stLangs"]', w).forEach((r) => { r.checked = r.value === dz.langs; r.disabled = ro; r.onchange = () => setLangs(r.value); });
  $("#stOrder", w).value = dz.order; $("#stOrder", w).disabled = ro;
  $("#stOrder", w).onchange = (e) => setLangs("both", e.target.value);
  $("#stOrderRow", w).classList.toggle("hide", dz.langs !== "both");
  $("#stLangNote", w).textContent = dz.langs === "both"
    ? "Write the English and Arabic versions separately (switch with English / العربية at the top). Everyone gets both, one after the other, with both subject lines joined by “·”."
    : "If the Arabic version has no subject or no content, Arabic subscribers get the English one.";
  ls.onchange = (e) => {
    const c = e.target;
    issue.list_ids = c.value ? $$("input", ls).filter((x) => x.value && x.checked).map((x) => x.value) : [];
    issue.list_id = issue.list_ids[0] || null;
    showLists(); changed(false);
  };
  $("#stCopy", w).disabled = $("#stClear", w).disabled = ro;
  $("#stCopy", w).onclick = () => { if (!confirm("Replace the whole Arabic version with a copy of the English one?")) return; snapshot(); issue.body_ar = clone(issue.body_en); changed(); lang = "ar"; tab = "content"; renderAll(); };
  $("#stClear", w).onclick = () => { if (!confirm("Remove the Arabic version? Arabic subscribers will get the English email.")) return; snapshot(); issue.body_ar = []; issue.subject_ar = ""; issue.preheader_ar = ""; changed(); renderAll(); };
  ed.append(w);
}

// "own": each subscriber gets their language; "both": one email with both, stacked
function setLangs(v, order) {
  if (readOnly()) return;
  snapshot();
  setDesign(order ? { langs: v, order } : { langs: v });
  if (v === "both" && !hasArContent()) {
    issue.body_ar = clone(issue.body_en);
    toast("Arabic started from the English layout. Switch to العربية to translate it.");
  }
  changed(); renderAll();
}
const bilingual = () => design().langs === "both";
const hasArContent = () => (issue.body_ar || []).some((b) => b.type !== "style");

// ── preview ─────────────────────────────────────────────────────────────
let pvTimer = null;
function renderPreview(now) {
  clearTimeout(pvTimer);
  if (!now) { pvTimer = setTimeout(() => renderPreview(true), 120); return; }
  if (!issue) return;
  $$("#cmDev button").forEach((b) => b.classList.toggle("on", b.dataset.d === device));
  const mail = issueEmail({ issue, lang, unsubUrl: "#unsubscribe" });
  $("#pvSubj").textContent = mail.subject;
  $("#pvPre").textContent = mail.preheader || mail.text.replace(/\s+/g, " ").slice(0, 120);
  $("#pvSubj").dir = $("#pvPre").dir = mail.lang === "ar" ? "rtl" : mail.lang === "both" ? "auto" : "ltr";
  $("#cmLangs").value = design().langs; $("#cmLangs").disabled = readOnly();
  $("#pvNote").innerHTML = bilingual()
    ? `<div class="pv-note">${hasArContent() ? "Everyone gets this one email with both languages." : "The Arabic version is empty, so this goes out in English only. Switch to العربية to write it."}</div>`
    : lang === "ar" && mail.lang !== "ar"
    ? `<div class="pv-note">No Arabic ${issue.subject_ar ? "content" : "subject"} yet: Arabic subscribers get this English email.</div>` : "";
  const box = $("#pvMail");
  box.classList.toggle("mobile", device === "mobile");
  const fr = $("#pvFrame"), tx = $("#pvText");
  fr.classList.toggle("hide", device === "text"); tx.classList.toggle("hide", device !== "text");
  if (device === "text") { tx.textContent = `Subject: ${mail.subject}\n\n${mail.text}`; return; }
  let y = 0; try { y = fr.contentWindow.scrollY; } catch {}
  // links in the preview open in a new tab instead of navigating the frame
  fr.srcdoc = mail.html.replace("<head>", '<head><base target="_blank">');
  fr.onload = () => { try { fr.contentWindow.scrollTo(0, y); } catch {} };
}

// ── saving / undo ───────────────────────────────────────────────────────
// `baseline` is the state after the last change; snapshot() saves it before a change
let baseline = "", lastChange = 0, justSnapped = false, afterStructural = false;
function snapshot() {
  justSnapped = true;
  if (!baseline || undo[undo.length - 1] === baseline) return;
  undo.push(baseline); if (undo.length > 100) undo.shift(); redo = [];
}
const FIELDS = ["title", "subject_en", "subject_ar", "preheader_en", "preheader_ar", "body_en", "body_ar", "list_ids"];
const pick = (x) => ({ ...Object.fromEntries(FIELDS.map((k) => [k, x[k] ?? null])), list_ids: listIdsOf(x) });
function restore(from, to) {
  if (!from.length || readOnly()) return;
  to.push(JSON.stringify(pick(issue)));
  Object.assign(issue, JSON.parse(from.pop()));
  baseline = JSON.stringify(pick(issue)); lastChange = 0; justSnapped = false;
  sel = -1; dirty = true; renderAll(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 1200);
}
const doUndo = () => restore(undo, redo);
const doRedo = () => restore(redo, undo);

// typing: a new undo step after each pause of 1.5 s, so steps are phrases, not letters
function changed(preview = true) {
  if (readOnly()) return;
  if (justSnapped) { justSnapped = false; afterStructural = true; }
  else if (afterStructural || Date.now() - lastChange > 1500) { snapshot(); justSnapped = false; afterStructural = false; }
  lastChange = Date.now();
  baseline = JSON.stringify(pick(issue));
  dirty = true; renderSaved();
  $("#cmUndo").disabled = !undo.length; $("#cmRedo").disabled = !redo.length;
  if (preview) renderPreview();
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 1200);
}
async function save() {
  clearTimeout(saveTimer);
  if (!issue || !dirty || readOnly()) return saving;
  if (saving) { await saving; return save(); }
  dirty = false; renderSaved("Saving…");
  const payload = { id: issue.id, ...pick(issue) };
  saving = admin("issue_save", payload).then((row) => {
    issue.updated_at = row.updated_at; lastSaved = new Date(row.updated_at); renderSaved();
  }).catch((e) => {
    dirty = true; renderSaved(`Not saved: ${e.message}`); clearTimeout(saveTimer); saveTimer = setTimeout(save, 5000);
  }).finally(() => { saving = null; });
  return saving;
}
function renderSaved(msg) {
  const el = $("#cmSaved"); if (!el) return;
  el.classList.toggle("warn", /^Not saved/.test(msg || ""));
  el.textContent = msg || (readOnly() ? "Read only" : dirty ? "Unsaved changes" : lastSaved ? `Saved ${lastSaved.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "");
}
window.addEventListener("beforeunload", (e) => { if (issue && (dirty || saving)) { save(); e.preventDefault(); e.returnValue = ""; } });

// ── test + send ─────────────────────────────────────────────────────────
function problems() {
  const out = [];
  if (!issue.subject_en) out.push("The English subject line is empty.");
  if (!(issue.body_en || []).some((b) => b.type !== "style")) out.push("The English version has no content.");
  for (const l of ["en", "ar"]) for (const b of issue[`body_${l}`] || []) {
    if (b.type === "button" && !/^(https?:|mailto:|tel:)/i.test(b.href || "")) out.push(`A button in the ${l === "ar" ? "Arabic" : "English"} version has no link, so it won't show.`);
    if (b.type === "image" && !b.src) out.push(`An image in the ${l === "ar" ? "Arabic" : "English"} version has no picture yet.`);
    if (b.type === "image" && b.src && !b.alt) out.push(`An image in the ${l === "ar" ? "Arabic" : "English"} version has no description (alt text).`);
  }
  if (bilingual()) {
    if (!hasArContent()) out.push("“Both languages” is on but the Arabic version is empty, so everyone gets English only.");
    else if (!issue.subject_ar) out.push("The Arabic subject line is empty, so the subject will be English only.");
  } else if (hasArContent() && !issue.subject_ar) out.push("The Arabic version has content but no subject, so Arabic subscribers will get English.");
  return out;
}

function testModal() {
  const hasAr = (issue.body_ar || []).some((b) => b.type !== "style") && issue.subject_ar;
  const m = modal(`<h2>Send a test</h2>
    <p class="muted">Sends this email only to the addresses below (up to 5), with “[TEST]” in the subject. Subscribers get nothing.</p>
    <label>Send to</label><input type="text" id="tTo" placeholder="you@example.com, colleague@example.com" value="${esc(localStorage.getItem("wcNewsTestTo") || "")}">
    ${bilingual() ? `<input type="hidden" id="tLang" value="en"><p class="muted">Sends the one email with both languages.</p>` : `<label>Version</label><select id="tLang"><option value="en">English</option><option value="ar" ${!hasAr ? "disabled" : ""}>Arabic${!hasAr ? " (not ready)" : ""}</option><option value="both" ${!hasAr ? "disabled" : ""}>Both (two separate emails)</option></select>`}
    <p id="tOut"></p>
    <div class="btns"><button class="b ghost" data-close>Close</button><button class="b" id="tGo">Send test</button></div>`);
  if (lang === "ar" && hasAr && !bilingual()) $("#tLang", m).value = "ar";
  $("#tGo", m).onclick = async () => {
    const to = $("#tTo", m).value.split(/[\s,;]+/).filter(Boolean);
    if (!to.length) return ($("#tOut", m).textContent = "Add at least one address.");
    if (to.length > 5) return ($("#tOut", m).textContent = "Up to 5 addresses.");
    $("#tGo", m).disabled = true; $("#tOut", m).textContent = "Saving and sending…";
    try {
      await save();
      const r = await sendApi({ issue: issue.id, mode: "test", to, lang: $("#tLang", m).value });
      localStorage.setItem("wcNewsTestTo", to.join(", "));
      const ok = r.results.filter((x) => x.ok).length;
      $("#tOut", m).innerHTML = r.provider === "log"
        ? `<span class="warn">The mail provider is set to “log”, so nothing was really delivered. Set NEWS_MAIL_PROVIDER to ses in Vercel.</span>`
        : `${ok} of ${r.results.length} sent.${r.results.filter((x) => !x.ok).map((x) => `<br><span class="warn">${esc(x.to)}: ${esc(x.error)}</span>`).join("")}`;
    } catch (e) { $("#tOut", m).innerHTML = `<span class="warn">${esc(e.message)}</span>`; }
    $("#tGo", m).disabled = false;
  };
}

async function sendModal() {
  await save();
  const issues = problems();
  const m = modal(`<h2>${issue.status === "sending" ? "Continue sending" : "Send this email"}</h2><div id="sBody" class="muted">Checking the audience…</div>`);
  let st;
  try { st = await sendApi({ issue: issue.id, mode: "status" }); } catch (e) { $("#sBody", m).innerHTML = `<p class="warn">${esc(e.message)}</p><div class="btns"><button class="b ghost" data-close>Close</button></div>`; return; }
  const a = st.audience || {}, chosen = listIdsOf(issue).map(listNameOf);
  const hasAr = (issue.body_ar || []).some((b) => b.type !== "style") && issue.subject_ar;
  const total = Number(a.total || 0);
  $("#sBody", m).classList.remove("muted");
  $("#sBody", m).innerHTML = `
    <table class="summary">
      <tr><td>Subject</td><td><b>${esc(issue.subject_en || "")}</b>${hasAr ? `<br><span dir="rtl">${esc(issue.subject_ar)}</span>` : ""}</td></tr>
      <tr><td>To</td><td>${chosen.length > 1 ? `The lists ${chosen.map((n) => `<b>${esc(n)}</b>`).join(", ")} <span class="muted">(people on more than one get it once)</span>` : chosen.length ? `The list <b>${esc(chosen[0])}</b>` : "<b>Everyone</b> who is subscribed"}</td></tr>
      <tr><td>People</td><td><b>${fmt(total)}</b> ${bilingual() && hasArContent() ? "— everyone gets one email with English and Arabic" : `(${fmt(a.en)} English, ${fmt(a.ar)} Arabic${!hasAr && a.ar ? " — they'll get English" : ""})`}</td></tr>
      ${st.progress && st.progress.counts && Object.keys(st.progress.counts).length ? `<tr><td>So far</td><td>${Object.entries(st.progress.counts).map(([k, v]) => `${fmt(v)} ${k}`).join(" · ")}</td></tr>` : ""}
    </table>
    <div id="sUnknown"></div>
    ${issues.length ? `<div class="cm-banner warn" style="margin-top:12px">${issues.map(esc).join("<br>")}</div>` : ""}
    ${st.provider === "log" ? `<div class="cm-banner warn">The mail provider is “log”: sending is switched off. Set NEWS_MAIL_PROVIDER to ses in Vercel first.</div>` : ""}
    <p>This can't be undone. Send a test to yourself first if you haven't.</p>
    <label>To confirm, type the number of people: <b>${fmt(total)}</b></label>
    <input type="text" id="sConfirm" inputmode="numeric" autocomplete="off">
    <div class="bar hide" id="sBar"><i></i></div><p id="sOut"></p>
    <div class="btns"><button class="b ghost" data-close>Cancel</button><button class="b" id="sGo" disabled>Send to ${fmt(total)} people</button></div>`;
  const go = $("#sGo", m);
  // rows whose result is unknown (a send that was cut off): the admin decides
  const showUnknown = (progress) => {
    const n = Number((progress && progress.unknown) || 0);
    const box = $("#sUnknown", m);
    if (!n) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="cm-banner warn" style="margin-top:12px">
      <b>${fmt(n)} ${n === 1 ? "person" : "people"}: not sure if it was delivered.</b> An earlier send was cut off before their result was saved, so it may or may not have reached them. They won't be emailed again unless you choose to.
      <div class="row" style="margin-top:10px"><button class="b ghost" data-resolve="mark_sent">Count them as sent (send nothing)</button><button class="b ghost" data-resolve="resend">Send to them again (some may get it twice)</button></div></div>`;
    box.onclick = async (e) => {
      const b = e.target.closest("[data-resolve]"); if (!b) return;
      if (b.dataset.resolve === "resend" && !confirm(`Send to these ${n} people again? Anyone who already got it will get it a second time.`)) return;
      b.disabled = true;
      try {
        const r = await sendApi({ issue: issue.id, mode: "resolve", confirm: issue.id, action: b.dataset.resolve });
        toast(b.dataset.resolve === "resend" ? `${fmt(r.changed)} put back in the queue. Press Send to send them.` : `${fmt(r.changed)} counted as sent.`);
        showUnknown(r.progress);
        issue = { ...issue, ...(await admin("issue_get", { id: issue.id })) }; renderAll();
      } catch (err) { toast(err.message); b.disabled = false; }
    };
  };
  showUnknown(st.progress);
  $("#sConfirm", m).oninput = (e) => (go.disabled = e.target.value.replace(/[^\d]/g, "") !== String(total) || total === 0 || st.provider === "log");
  go.onclick = async () => {
    go.disabled = true; $("#sConfirm", m).disabled = true; m.querySelector("[data-close]").textContent = "Hide";
    const bar = $("#sBar", m); bar.classList.remove("hide");
    let sent = 0;
    try {
      let p = {};
      for (let round = 0, errors = 0; round < 2000; round++) {
        let r;
        // a cut connection is safe to retry: rows already handed out are never taken again
        try { r = await sendApi({ issue: issue.id, mode: "send", confirm: issue.id }); errors = 0; }
        catch (err) {
          if (++errors > 3 || (err.status && err.status < 500)) throw err;
          $("#sOut", m).textContent = "Connection hiccup, carrying on…";
          await new Promise((res) => setTimeout(res, 3000 * errors));
          continue;
        }
        p = r.progress || {};
        const c = p.counts || {};
        sent = (c.sent || 0);
        const done = total ? Math.min(100, Math.round(((c.sent || 0) + (c.failed || 0) + (c.skipped || 0) + (c.unknown || 0)) / Math.max(total, 1) * 100)) : 100;
        bar.firstElementChild.style.width = `${done}%`;
        $("#sOut", m).textContent = `${fmt(c.sent || 0)} sent${c.failed ? `, ${fmt(c.failed)} failed` : ""}${p.remaining ? `, ${fmt(p.remaining)} to go…` : "."}`;
        if (!p.remaining) break;
      }
      issue = { ...issue, ...(await admin("issue_get", { id: issue.id })) };
      showUnknown(p);
      $("#sOut", m).textContent += p.unknown ? " Some results are unknown: see above." : " Done.";
      toast(`Sent to ${fmt(sent)} people.`);
      renderAll();
    } catch (e) {
      $("#sOut", m).innerHTML = `<span class="warn">${esc(e.message)}. Sending stopped. Nobody will get it twice: open Send again to see where it stopped and continue.</span>`;
      try { issue = { ...issue, ...(await admin("issue_get", { id: issue.id })) }; renderAll(); } catch {}
    }
  };
}

// ── analytics tab ───────────────────────────────────────────────────────
const apane = () => $("#analyticsPane");
const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const rateTxt = (a, b) => { const r = rate(a, b); return r == null ? "–" : `${r}%`; };

function growthChart(g) {
  if (!g.length) return "";
  const W = 900, H = 220, pl = 44, pr = 12, pt = 12, pb = 26;
  const iw = W - pl - pr, ih = H - pt - pb;
  const maxT = Math.max(1, ...g.map((x) => x.total));
  const maxB = Math.max(1, ...g.map((x) => Math.max(x.joined, x.unsubscribed + x.bounced)));
  const step = iw / g.length, bw = Math.max(3, step * 0.32);
  const y = (v) => pt + ih - (v / maxT) * ih;
  const yb = (v) => (v / maxB) * (ih * 0.35);
  const line = g.map((x, i) => `${i ? "L" : "M"}${(pl + step * i + step / 2).toFixed(1)},${y(x.total).toFixed(1)}`).join("");
  const ticks = [0, Math.round(maxT / 2), maxT];
  const lab = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `<div class="an-legend"><span><i style="background:var(--ink)"></i>Subscribed (total)</span><span><i style="background:var(--ink);opacity:.35"></i>Joined that week</span><span><i style="background:var(--warn)"></i>Left that week</span></div>
  <svg class="an-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Subscribers by week">
    ${ticks.map((t) => `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" stroke="currentColor" stroke-opacity=".12"/><text x="${pl - 6}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join("")}
    ${g.map((x, i) => { const cx = pl + step * i + step / 2; const base = pt + ih;
      return `<g><title>Week of ${lab(x.week)}: ${fmt(x.total)} subscribed, ${fmt(x.joined)} joined, ${fmt(x.unsubscribed)} unsubscribed, ${fmt(x.bounced)} bounced</title>
        <rect x="${cx - bw - 1}" y="${base - yb(x.joined)}" width="${bw}" height="${yb(x.joined)}" fill="var(--ink)" opacity=".35"/>
        <rect x="${cx + 1}" y="${base - yb(x.unsubscribed + x.bounced)}" width="${bw}" height="${yb(x.unsubscribed + x.bounced)}" fill="var(--warn)"/>
        <rect x="${cx - step / 2}" y="${pt}" width="${step}" height="${ih}" fill="transparent"/></g>`; }).join("")}
    <path d="${line}" fill="none" stroke="var(--ink)" stroke-width="2"/>
    ${g.map((x, i) => ((i % 4 === 0 && g.length - 1 - i >= 2) || i === g.length - 1 ? `<text x="${pl + step * i + step / 2}" y="${H - 8}" text-anchor="middle">${lab(x.week)}</text>` : "")).join("")}
  </svg>`;
}

async function loadAnalytics() {
  apane().innerHTML = `<h1>Analytics</h1><p class="muted">Loading…</p>`;
  let a;
  try {
    const [res, ls] = await Promise.all([admin("analytics"), lists.length ? lists : admin("lists")]);
    a = res; lists = ls;
  } catch (e) { apane().innerHTML = `<h1>Analytics</h1><p class="warn">${esc(e.message)}</p>`; return; }
  const issues = a.issues || [], sub = a.subscribers || {};
  const sum = (k) => issues.reduce((t, x) => t + Number(x[k] || 0), 0);
  const tracked = issues.filter((x) => x.opened || x.clicked); // emails sent with tracking on
  const tSent = tracked.reduce((t, x) => t + Number(x.sent), 0);
  const anyDelivered = issues.some((x) => x.delivered);
  apane().innerHTML = `
    <div class="em-head"><h1>Analytics</h1><button class="b ghost" id="anRefresh">Refresh</button></div>
    <div class="cards">
      <div class="card"><div class="n">${fmt(sub.active)}</div><div class="l">Subscribed now</div></div>
      <div class="card"><div class="n">${fmt(sub.joined_30d)}</div><div class="l">Joined, last 30 days</div></div>
      <div class="card"><div class="n">${fmt(sub.left_30d)}</div><div class="l">Left, last 30 days</div></div>
      <div class="card"><div class="n">${fmt(issues.length)}</div><div class="l">Emails sent</div></div>
      <div class="card"><div class="n">${tracked.length ? rateTxt(tracked.reduce((t, x) => t + Number(x.opened), 0), tSent) : "–"}</div><div class="l">Average open rate</div></div>
      <div class="card"><div class="n">${tracked.length ? rateTxt(tracked.reduce((t, x) => t + Number(x.clicked), 0), tSent) : "–"}</div><div class="l">Average click rate</div></div>
    </div>
    <h2>Subscribers, last 26 weeks</h2>
    ${growthChart(a.growth || [])}
    <p class="muted" style="font-size:13px;margin-top:0">${fmt(sub.unsubscribed)} unsubscribed and ${fmt(Number(sub.bounced || 0) + Number(sub.complained || 0))} bounced or marked as spam since the start.</p>
    <h2>Every email</h2>
    ${issues.length ? `<table><thead><tr><th>Email</th><th class="num">Sent</th>${anyDelivered ? `<th class="num">Delivered</th>` : ""}<th>Opened</th><th>Clicked</th><th class="num">Bounced</th><th class="num">Unsubscribed</th><th></th></tr></thead><tbody>
    ${issues.map((x) => { const on = x.opened || x.clicked; const o = on ? rate(x.opened, x.sent) : null, c = on ? rate(x.clicked, x.sent) : null;
      return `<tr>
      <td><b>${esc(x.title || x.subject_en || "Untitled email")}</b><div class="muted em-sub">${x.sent_at ? when(x.sent_at) : esc(x.status)} · to ${esc(audienceLabel(x))}</div></td>
      <td class="num">${fmt(x.sent)}</td>
      ${anyDelivered ? `<td class="num">${fmt(x.delivered)}</td>` : ""}
      <td>${o == null ? "–" : `<span class="an-bar" style="width:${Math.round(o * 0.8)}px"></span>${o}% <span class="muted">(${fmt(x.opened)})</span>`}</td>
      <td>${c == null ? "–" : `<span class="an-bar" style="width:${Math.round(c * 0.8)}px"></span>${c}% <span class="muted">(${fmt(x.clicked)})</span>`}</td>
      <td class="num">${fmt(Number(x.bounced) + Number(x.complained) + Number(x.failed))}</td>
      <td class="num">${fmt(x.unsubscribed)}</td>
      <td class="em-actions"><button class="b ghost" data-anreport="${x.id}">Report</button></td></tr>`; }).join("")}</tbody></table>`
    : `<p class="muted">No emails have been sent yet.</p>`}
    <p class="muted" style="font-size:13px;margin-top:16px">Rates are out of the people each email was sent to. Opens are counted when images load: some apps block them (so real opens are higher) and Apple Mail loads them for privacy (which can count an open nobody made). A click on a link also counts as an open. Emails sent before tracking started show no opens or clicks. ${anyDelivered ? "" : "Delivered and bounced counts fill in once Amazon SES reports back to the site."}</p>`;
  $("#anRefresh").onclick = loadAnalytics;
  apane().onclick = (e) => {
    const b = e.target.closest("[data-anreport]"); if (!b) return;
    skipList = true; document.querySelector('nav button[data-tab="emails"]').click(); skipList = false;
    showReport(b.dataset.anreport);
  };
}

// ── wiring into the admin page ──────────────────────────────────────────
let skipList = false;
document.addEventListener("click", (e) => {
  const t = e.target.closest('nav button[data-tab="emails"]');
  if (t && !skipList) loadList();
  if (e.target.closest('nav button[data-tab="analytics"]')) loadAnalytics();
});
// reopen the email in the address bar after a reload (once logged in)
const m = location.hash.match(/^#email=([0-9a-f-]{36})$/i);
if (m && sessionStorage.getItem("wcNewsToken")) {
  const wait = setInterval(() => {
    if ($("#app") && !$("#app").classList.contains("hide")) { clearInterval(wait); document.querySelector('nav button[data-tab="emails"]').click(); openEmail(m[1]); }
  }, 200);
  setTimeout(() => clearInterval(wait), 10000);
}
