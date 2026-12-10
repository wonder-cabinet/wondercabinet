// Newsletter admin API — used by /news-admin (news-admin.html).
// POST /api/news?a=admin  { op, ...args }   Authorization: Bearer NEWS_ADMIN_TOKEN
//
// Each op maps to one function in the `newsletter` schema (see
// supabase/newsletter/007_lists_admin.sql). Only the listed arguments are
// passed through. Nothing here sends email.

import { rpc } from "./news-db.mjs";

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

export async function adminOp(body) {
  const make = OPS[body && body.op];
  if (!make) return { status: 400, json: { error: "unknown op" } };
  const [fn, args] = make(body);
  return { status: 200, json: await rpc(fn, args) };
}
