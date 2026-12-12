// Newsletter admin API — used by /news-admin (news-admin.html).
// POST /api/news?a=admin  { op, ...args }   Authorization: Bearer NEWS_ADMIN_TOKEN
//
// Each op maps to one function in the `newsletter` schema (see
// supabase/newsletter/007_lists_admin.sql). Only the listed arguments are
// passed through. Nothing here sends email.
//
// Emails (newsletter.issues), used by the composer:
//   issues                        → the 200 most recently edited issues (no bodies)
//   issue_get       { id }        → one issue
//   issue_save      { id?, ...fields } → create, or update a draft (sent issues are read-only)
//   issue_duplicate { id }        → a new draft copy
//   issue_delete    { id }        → deletes a draft
//   issue_report    { id }        → { issue, progress, links, rows: every recipient with status, sent, opened, clicked }
//   analytics                     → every sent email side by side, list growth by week (011_analytics.sql)
//   set_lang        { ids, lang }  → change subscribers' language; returns how many changed
//   image_upload    { name, type, data (base64) } → { url } — stored as a Sanity image asset (CDN)
// Sending stays in api/news.mjs?a=send (preview / test / send).

import { rpc, select, insertReturning, update, remove } from "./news-db.mjs";
import { sanityUploadImage } from "./sanity-client.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v) => (typeof v === "string" && UUID.test(v) ? v : null);
const uuids = (v) => (Array.isArray(v) ? v.filter((x) => UUID.test(String(x))).slice(0, 5000) : []);
const str = (v, n = 200) => (v == null ? null : String(v).slice(0, n));
const STATUSES = ["active", "unsubscribed", "bounced", "complained", "pending"];

const OPS = {
  stats: () => ["admin_stats", {}],
  lists: () => ["admin_lists", {}],
  list_save: (b) => ["admin_list_save", { p_id: uuidOrNull(b.id), p_name: str(b.name, 80), p_description: str(b.description, 500) }],
  list_delete: (b) => ["admin_list_delete", { p_id: uuidOrNull(b.id) }],
  subscribers: (b) => ["admin_subscribers", {
    p_q: str(b.q, 200),
    p_status: STATUSES.includes(b.status) ? b.status : null,
    p_list: uuidOrNull(b.list),
    p_limit: Math.min(Math.max(parseInt(b.limit, 10) || 50, 1), 5000),
    p_offset: Math.max(parseInt(b.offset, 10) || 0, 0),
  }],
  members: (b) => ["admin_members", { p_list: uuidOrNull(b.list), p_ids: uuids(b.ids), p_add: b.add === true }],
  set_status: (b) => ["admin_set_status", { p_ids: uuids(b.ids), p_status: b.status === "active" ? "active" : "unsubscribed" }],
  import: (b) => {
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 1000).map((r) => ({
      email: str(r && r.email, 320), name: str(r && r.name, 120), lang: str(r && r.lang, 20),
    })) : [];
    return ["admin_import", { p_rows: rows, p_list: uuidOrNull(b.list), p_source: str(b.source, 64) || "import", p_dry: b.dry !== false }];
  },
};

// ── emails (issues) ─────────────────────────────────────────────────────
const ISSUE_LIST = "id,title,subject_en,subject_ar,status,list_id,list_ids,sent_at,created_at,updated_at";
const BLOCK_TYPES = new Set(["style", "heading", "rich", "text", "image", "button", "event", "divider", "spacer"]);
const MAX_BODY = 400_000; // characters of JSON per language

function cleanBlocks(v) {
  if (!Array.isArray(v)) return [];
  const blocks = v.filter((b) => b && typeof b === "object" && BLOCK_TYPES.has(b.type)).slice(0, 300).map((b) => {
    const o = {};
    for (const [k, x] of Object.entries(b)) {
      if (/^[a-z_]{1,20}$/i.test(k) && (typeof x === "string" || typeof x === "number" || typeof x === "boolean")) {
        o[k] = typeof x === "string" ? x.slice(0, k === "html" ? 100_000 : 4000) : x;
      }
    }
    return o;
  });
  if (JSON.stringify(blocks).length > MAX_BODY) throw Object.assign(new Error("This email is too long to save."), { status: 413 });
  return blocks;
}

function issueFields(b) {
  const f = {};
  for (const k of ["title", "subject_en", "subject_ar", "preheader_en", "preheader_ar"]) if (k in b) f[k] = str(b[k], k === "title" ? 200 : 300);
  for (const k of ["body_en", "body_ar"]) if (k in b) f[k] = cleanBlocks(b[k]);
  // several lists (empty = everyone); list_id keeps the first for older readers
  if ("list_ids" in b || "list_id" in b) {
    const raw = Array.isArray(b.list_ids) && (b.list_ids.length || !b.list_id) ? b.list_ids : [b.list_id];
    f.list_ids = [...new Set(raw.map(uuidOrNull).filter(Boolean))].slice(0, 50);
    f.list_id = f.list_ids[0] || null;
  }
  return f;
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

const ISSUE_OPS = {
  issue_report: async (b) => {
    const id = uuidOrNull(b.id);
    const [issue] = id ? await select("issues", `id=eq.${id}&select=id,title,subject_en,subject_ar,status,sent_at,list_id,list_ids`) : [];
    if (!issue) return { status: 404, json: { error: "No such email" } };
    const cols = "id,status,to_email,attempts,sent_at,error,queued_at,subscriber:subscribers(email,name,lang)";
    const page = async (c) => {
      const out = [];
      for (let off = 0; ; off += 1000) {
        const rows = await select("sends", `issue_id=eq.${id}&kind=eq.issue&select=${c}&order=id&limit=1000&offset=${off}`);
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    };
    let rows, opens = true, clicks = true;
    try { rows = await page(`${cols},opened_at,last_opened_at,open_count,first_click_at,click_count,unsubscribed_at,delivered_at`); }
    catch {
      clicks = false; // before 011_analytics.sql is applied
      try { rows = await page(`${cols},opened_at,last_opened_at,open_count`); }
      catch { rows = await page(cols); opens = false; } // before 009_opens.sql is applied
    }
    const [progress, links] = await Promise.all([
      rpc("issue_progress", { p_issue_id: id }),
      clicks ? rpc("issue_links", { p_issue_id: id }).catch(() => []) : [],
    ]);
    return {
      issue, progress, links, opens_tracked: opens, clicks_tracked: clicks,
      rows: rows.map((r) => ({
        send_id: r.id, email: (r.subscriber && r.subscriber.email) || r.to_email, name: r.subscriber && r.subscriber.name,
        lang: r.subscriber && r.subscriber.lang, status: r.status, sent_at: r.sent_at, error: r.error,
        opened_at: r.opened_at || null, last_opened_at: r.last_opened_at || null, open_count: r.open_count || 0,
        first_click_at: r.first_click_at || null, click_count: r.click_count || 0,
        unsubscribed_at: r.unsubscribed_at || null, delivered_at: r.delivered_at || null,
      })),
    };
  },
  analytics: async () => {
    try { return await rpc("admin_analytics", {}); }
    catch (err) {
      if (/404|PGRST202|Could not find|does not exist/.test(String(err.message))) return { status: 409, json: { error: "Analytics needs the database update (011_analytics.sql) first." } };
      throw err;
    }
  },
  // a subscriber's language (which version of each email they get)
  set_lang: async (b) => {
    const ids = uuids(b.ids).slice(0, 1000);
    if (!ids.length || !["en", "ar"].includes(b.lang)) return { status: 400, json: { error: "ids and lang (en or ar) needed" } };
    const rows = await update("subscribers", `id=in.(${ids.join(",")})&select=id`, { lang: b.lang });
    return rows.length;
  },
  image_upload: async (b) => {
    const type = IMAGE_TYPES.includes(b.type) ? b.type : null;
    const buf = typeof b.data === "string" ? Buffer.from(b.data, "base64") : null;
    if (!type || !buf || !buf.length) return { status: 400, json: { error: "Send a JPG, PNG, GIF or WebP image." } };
    if (buf.length > 3_200_000) return { status: 413, json: { error: "Images must be under 3 MB." } };
    const name = String(b.name || "newsletter-image").replace(/[^\w.-]+/g, "-").slice(0, 80) || "newsletter-image";
    const doc = await sanityUploadImage(buf, name, type);
    // GIFs keep their animation only at the original URL; others get a 1200px-wide copy
    return { url: type === "image/gif" ? doc.url : `${doc.url}?w=1200&fit=max`, width: doc.metadata?.dimensions?.width, height: doc.metadata?.dimensions?.height };
  },
  issues: async () => select("issues", `select=${ISSUE_LIST}&order=updated_at.desc&limit=200`),
  issue_get: async (b) => {
    const id = uuidOrNull(b.id);
    const [row] = id ? await select("issues", `id=eq.${id}&select=*`) : [];
    return row || { status: 404, json: { error: "No such email" } };
  },
  issue_save: async (b) => {
    const id = uuidOrNull(b.id);
    const f = issueFields(b);
    if (!id) {
      const [row] = await insertReturning("issues", { title: "Untitled email", ...f, status: "draft" });
      return row;
    }
    const [row] = await update("issues", `id=eq.${id}&status=eq.draft`, f);
    if (row) return row;
    const [cur] = await select("issues", `id=eq.${id}&select=status`);
    return { status: cur ? 409 : 404, json: { error: cur ? `This email is ${cur.status} and can't be edited. Duplicate it to make changes.` : "No such email" } };
  },
  issue_duplicate: async (b) => {
    const id = uuidOrNull(b.id);
    const [src] = id ? await select("issues", `id=eq.${id}&select=*`) : [];
    if (!src) return { status: 404, json: { error: "No such email" } };
    const copy = issueFields(src);
    copy.title = `Copy of ${src.title || src.subject_en || "email"}`.slice(0, 200);
    const [row] = await insertReturning("issues", { ...copy, status: "draft" });
    return row;
  },
  issue_delete: async (b) => {
    const id = uuidOrNull(b.id);
    const rows = id ? await remove("issues", `id=eq.${id}&status=eq.draft`) : [];
    return rows.length ? { result: "ok" } : { status: 409, json: { error: "Only drafts can be deleted." } };
  },
};

export async function adminOp(body) {
  const issueOp = ISSUE_OPS[body && body.op];
  if (issueOp) {
    try {
      const r = await issueOp(body);
      return r && r.status && r.json ? r : { status: 200, json: r };
    } catch (err) {
      if (err.status) return { status: err.status, json: { error: err.message } };
      throw err;
    }
  }
  const make = OPS[body && body.op];
  if (!make) return { status: 400, json: { error: "unknown op" } };
  const [fn, args] = make(body);
  return { status: 200, json: await rpc(fn, args) };
}
